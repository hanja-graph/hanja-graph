#!/usr/bin/env python3
"""Convert the krdict XML dump into the app's korean_example_sentences seed.

Input:  *_20261219.xml shards (한국어기초사전 full download, 2026-12-19,
        CC BY-SA 2.0 KR — the same license as the existing krdict word list)
Output: ../../src/assets/sources/krdict/korean_example_sentences.sql

The example sentences live only in the XML (<SenseExample> elements inside
<Sense>), not in krdict.jsonl, so this script parses the shards directly.

Selection rules (as approved):
  * join key is the entry's first <Lemma writtenForm> (the Korean headword),
    matching how WordView links words;
  * only 문장 (sentences) and 구 (phrases) are kept — 대화 (dialogs) are
    dropped because each dialog is two lines and reads badly as a flashcard
    example;
  * 문장 are preferred over 구: a word's sentences come first (in source
    order), then phrases fill the remaining slots;
  * duplicates (same sentence text for the same word) are dropped;
  * at most 3 examples per word, numbered 0..2 in the `rank` column.

Whitespace inside a sentence is collapsed to single spaces so every row stays
on one line (the shipped SQL is validated line-by-line by a Vitest test).

Output mirrors the tudien generator: chunked multi-row INSERTs (a single
giant INSERT exhausts the WASM heap / SAH-pool journal in the browser and
fails with SQLITE_IOERR), re-read and re-validate before declaring success,
non-zero exit on any failure.

Usage:
    python3 generate_example_sentences_sql.py
"""
import glob
import os
import re
import sys
import xml.etree.ElementTree as ET

SHARD_GLOB = "*_20261219.xml"
OUTPUT = "../../src/assets/sources/krdict/korean_example_sentences.sql"

# Rows per INSERT statement. A single giant INSERT exhausts the WASM heap /
# SAH-pool journal in the browser and fails with SQLITE_IOERR; small
# statements keep per-statement memory bounded.
CHUNK_SIZE = 500

# Example types worth keeping, in preference order: full sentences first,
# then phrases. 대화 (dialogs) and anything else is dropped.
PREFERRED_TYPES = ("문장", "구")

MAX_EXAMPLES_PER_WORD = 3


def feat(elem, att):
    """Return the val of the first direct-child <feat att=att>."""
    for f in elem:
        if f.tag == "feat" and f.get("att") == att:
            return f.get("val")
    return None


def sql_escape(text: str) -> str:
    """Escape single quotes for SQL string literals."""
    return text.replace("'", "''")


def normalize(text: str) -> str:
    """Collapse whitespace runs to single spaces and strip the ends."""
    return " ".join(text.split())


def main():
    script_dir = os.path.dirname(os.path.abspath(__file__))
    output_path = os.path.normpath(os.path.join(script_dir, OUTPUT))

    shards = sorted(glob.glob(os.path.join(script_dir, SHARD_GLOB)))
    if not shards:
        print(f"ERROR: no shards matching {SHARD_GLOB} found", file=sys.stderr)
        sys.exit(1)

    stats = {
        "entries": 0,
        "entries_with_examples": 0,
        "examples_seen": 0,
        "kept_sentence": 0,
        "kept_phrase": 0,
        "dropped_dialog": 0,
        "dropped_other_type": 0,
        "dropped_duplicate": 0,
        "dropped_cap": 0,
        "dropped_empty": 0,
    }
    # word -> {type -> ordered unique sentences}, plus per-word dedupe set
    examples: dict = {}
    for path in shards:
        for _, elem in ET.iterparse(path, events=("end",)):
            if elem.tag != "LexicalEntry":
                continue
            stats["entries"] += 1
            lemma = elem.find("Lemma")
            word = feat(lemma, "writtenForm") if lemma is not None else None
            if not word:
                elem.clear()
                continue
            word = word.strip()
            by_type = {t: [] for t in PREFERRED_TYPES}
            seen = set()
            had_any = False
            for se in elem.iter("SenseExample"):
                ex_type = feat(se, "type")
                for ex in se.findall("feat"):
                    if ex.tag != "feat" or ex.get("att") != "example":
                        continue
                    value = ex.get("val")
                    if value is None:
                        stats["dropped_empty"] += 1
                        continue
                    stats["examples_seen"] += 1
                    had_any = True
                    sentence = normalize(value)
                    if not sentence:
                        stats["dropped_empty"] += 1
                        continue
                    if ex_type == "대화":
                        stats["dropped_dialog"] += 1
                        continue
                    if ex_type not in PREFERRED_TYPES:
                        stats["dropped_other_type"] += 1
                        continue
                    if sentence in seen:
                        stats["dropped_duplicate"] += 1
                        continue
                    seen.add(sentence)
                    by_type[ex_type].append(sentence)
            if had_any:
                stats["entries_with_examples"] += 1
            if word in examples:
                # Multiple entries share a headword (rare): merge, deduping.
                existing = examples[word]
                existing_seen = existing["seen"]
                for ex_type in PREFERRED_TYPES:
                    for sentence in by_type[ex_type]:
                        if sentence in existing_seen:
                            stats["dropped_duplicate"] += 1
                            continue
                        existing_seen.add(sentence)
                        existing[ex_type].append(sentence)
            else:
                examples[word] = {
                    "문장": by_type["문장"],
                    "구": by_type["구"],
                    "seen": seen,
                }
            elem.clear()

    rows = []  # (hangul, sentence, rank)
    for word, buckets in examples.items():
        kept = 0
        for ex_type in PREFERRED_TYPES:
            for sentence in buckets[ex_type]:
                if kept >= MAX_EXAMPLES_PER_WORD:
                    stats["dropped_cap"] += 1
                    continue
                if ex_type == "문장":
                    stats["kept_sentence"] += 1
                else:
                    stats["kept_phrase"] += 1
                rows.append((word, sentence, kept))
                kept += 1

    # Deterministic order: by headword, then by rank within the word.
    rows.sort(key=lambda r: (r[0], r[2]))

    header = [
        "-- korean_example_sentences seed generated from the 한국어기초사전",
        "-- (Basic Korean Dictionary) XML dump, CC BY-SA 2.0 KR.  Regenerate with:",
        "--   python3 data-raw/krdict/generate_example_sentences_sql.py",
        "-- Sentences (문장) preferred over phrases (구); dialogs (대화) dropped;",
        "-- at most 3 examples per word (rank 0..2).",
        "-- Split into many INSERT statements: a single giant INSERT can",
        "-- exhaust the WASM heap / SAH-pool journal and fail with SQLITE_IOERR.",
    ]
    body = []
    for hangul, sentence, rank in rows:
        body.append(
            f"('{sql_escape(hangul)}', '{sql_escape(sentence)}', {rank})"
        )

    lines = list(header)
    for i in range(0, len(body), CHUNK_SIZE):
        chunk = body[i : i + CHUNK_SIZE]
        lines.append("INSERT INTO `korean_example_sentences` VALUES")
        lines.append(",\n".join(chunk))
        lines.append("ON CONFLICT DO NOTHING;")

    os.makedirs(os.path.dirname(output_path), exist_ok=True)
    with open(output_path, "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")

    # ---- Self-validation: re-read and check every schema constraint. ----
    content = open(output_path, encoding="utf-8").read()
    # Groups 1-2 = hangul, sentence captured WITHOUT the surrounding quotes;
    # group 3 = rank (integer 0..2).
    row_re = re.compile(
        r"^\('((?:[^']|'')*)', '((?:[^']|'')*)', ([0-2])\)[,]?$"
    )
    errors = []
    seen_words = set()
    seen_pairs = set()
    rank_counts = {}
    row_count = 0
    for line in content.split("\n"):
        if not line.startswith("("):
            continue
        m = row_re.match(line)
        if not m:
            errors.append(f"unparseable row: {line[:80]}")
            continue
        row_count += 1
        hangul = m.group(1).replace("''", "'")
        sentence = m.group(2).replace("''", "'")
        rank = int(m.group(3))
        if not hangul:
            errors.append(f"empty headword: {line[:80]}")
        if not sentence:
            errors.append(f"empty sentence for {hangul}")
        pair = (hangul, sentence)
        if pair in seen_pairs:
            errors.append(f"duplicate pair: {hangul}/{sentence}")
        seen_pairs.add(pair)
        rank_counts.setdefault(hangul, set()).add(rank)
        seen_words.add(hangul)

    if row_count != len(body):
        errors.append(
            f"row count mismatch: wrote {len(body)}, re-read {row_count}"
        )
    for hangul, ranks in rank_counts.items():
        if ranks != set(range(len(ranks))):
            errors.append(f"non-contiguous ranks for {hangul}: {sorted(ranks)}")
        if len(ranks) > MAX_EXAMPLES_PER_WORD:
            errors.append(f"too many examples for {hangul}: {len(ranks)}")

    print(f"wrote {output_path}")
    print(f"  entries read:                {stats['entries']}")
    print(f"  entries with examples:       {stats['entries_with_examples']}")
    print(f"  example elements seen:       {stats['examples_seen']}")
    print(f"  dropped (대화):               {stats['dropped_dialog']}")
    print(f"  dropped (other type):        {stats['dropped_other_type']}")
    print(f"  dropped (duplicate):         {stats['dropped_duplicate']}")
    print(f"  dropped (empty/whitespace):  {stats['dropped_empty']}")
    print(f"  dropped (cap of {MAX_EXAMPLES_PER_WORD}):       {stats['dropped_cap']}")
    print(f"  kept sentences (문장):        {stats['kept_sentence']}")
    print(f"  kept phrases (구):            {stats['kept_phrase']}")
    print(f"  SQL rows written:             {len(body)}")
    print(f"  unique words covered:         {len(seen_words)}")
    if errors:
        print(
            f"\nVALIDATION FAILED ({len(errors)} errors):", file=sys.stderr
        )
        for e in errors[:20]:
            print(f"  {e}", file=sys.stderr)
        sys.exit(1)
    print("\nvalidation: OK (all rows satisfy PK + NOT NULL + cap)")


if __name__ == "__main__":
    main()