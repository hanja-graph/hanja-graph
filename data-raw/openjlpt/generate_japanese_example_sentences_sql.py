#!/usr/bin/env python3
"""Convert the OpenJLPT vocabulary JSON into the app's
japanese_example_sentences seed.

Input:  vocab-n5.json … vocab-n1.json  (OpenJLPT, https://github.com/evanclan/OpenJLPT,
        CC BY-SA 4.0)
Output: ../../src/assets/sources/openjlpt/japanese_example_sentences.sql

The example sentences come from each entry's `examples` array, using the
`ja` field verbatim. The `furigana` field carries {会|あ} markup and is
never used here (verified: no `ja` value contains `{`).

Key derivation mirrors generate_japanese_word_list_sql.py exactly, so the
(hanja, reading) key matches the word-list row WordView looks up:
  * hanja   = the surface `word` when it contains kanji, else NULL;
  * reading = the kana `reading` for kanji words; for kana-only words the
    surface form is kept verbatim (equals `word`).

Selection rules (as approved):
  * at most 3 examples per word, numbered 0..2 in the `rank` column;
  * duplicates (same sentence text for the same key) are dropped;
  * keys with NULL hanja are de-duplicated in Python — SQLite treats NULLs
    as distinct in PRIMARY KEYs, so `ON CONFLICT DO NOTHING` would NOT
    catch duplicate (NULL, reading, rank) rows.

Whitespace inside a sentence is collapsed to single spaces so every row
stays on one line (the shipped SQL is validated line-by-line by a Vitest
test).

Output mirrors the krdict generator: chunked multi-row INSERTs (a single
giant INSERT exhausts the WASM heap / SAH-pool journal in the browser and
fails with SQLITE_IOERR), re-read and re-validate before declaring
success, non-zero exit on any failure.

Usage:
    python3 generate_japanese_example_sentences_sql.py
"""
import json
import os
import re
import sys

INPUTS = [(f"vocab-{lvl}.json", lvl) for lvl in ("n5", "n4", "n3", "n2", "n1")]
OUTPUT = "../../src/assets/sources/openjlpt/japanese_example_sentences.sql"

# Rows per INSERT statement. A single giant INSERT exhausts the WASM heap /
# SAH-pool journal in the browser and fails with SQLITE_IOERR; small
# statements keep per-statement memory bounded.
CHUNK_SIZE = 500

MAX_EXAMPLES_PER_WORD = 3

# CJK ideograph blocks that count as "contains kanji" (same as the word
# list generator).
KANJI_RANGES = (
    (0x3400, 0x4DBF),    # CJK Unified Ideographs Extension A
    (0x4E00, 0x9FFF),    # CJK Unified Ideographs
    (0xF900, 0xFAFF),    # CJK Compatibility Ideographs
    (0x20000, 0x2A6DF),  # CJK Unified Ideographs Extension B
)


def has_kanji(s: str) -> bool:
    """True if any codepoint of s is a CJK ideograph."""
    return any(
        any(lo <= ord(ch) <= hi for lo, hi in KANJI_RANGES) for ch in s
    )


def sql_escape(text: str) -> str:
    """Escape single quotes for SQL string literals."""
    return text.replace("'", "''")


def normalize(text: str) -> str:
    """Collapse whitespace runs to single spaces and strip the ends."""
    return " ".join(text.split())


def main():
    script_dir = os.path.dirname(os.path.abspath(__file__))
    output_path = os.path.normpath(os.path.join(script_dir, OUTPUT))

    stats = {
        "entries": 0,
        "entries_with_examples": 0,
        "examples_seen": 0,
        "dropped_empty": 0,
        "dropped_markup": 0,
        "dropped_duplicate": 0,
        "dropped_cap": 0,
        "kept": 0,
    }
    # key: (hanja or None, reading) -> {"sentences": [...], "seen": set()}
    examples: dict = {}
    for path, _level in INPUTS:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
        for w in data:
            stats["entries"] += 1
            word = w["word"]
            reading = w["reading"]

            # Same key derivation as the word list generator.
            if has_kanji(word):
                hanja = word
                r = reading
            else:
                hanja = None
                r = word  # surface form kept verbatim; equals reading here

            ex_list = w.get("examples") or []
            if ex_list:
                stats["entries_with_examples"] += 1
            bucket = examples.get((hanja, r))
            if bucket is None:
                bucket = {"sentences": [], "seen": set()}
                examples[(hanja, r)] = bucket
            for ex in ex_list:
                value = ex.get("ja")
                if not value:
                    stats["dropped_empty"] += 1
                    continue
                stats["examples_seen"] += 1
                sentence = normalize(value)
                if not sentence:
                    stats["dropped_empty"] += 1
                    continue
                if "{" in sentence:
                    # Furigana markup leaked into `ja` — verified never to
                    # happen, but drop defensively rather than ship markup.
                    stats["dropped_markup"] += 1
                    continue
                if sentence in bucket["seen"]:
                    stats["dropped_duplicate"] += 1
                    continue
                bucket["seen"].add(sentence)
                bucket["sentences"].append(sentence)

    rows = []  # (hanja or None, reading, sentence, rank)
    for (hanja, reading), bucket in examples.items():
        kept = 0
        for sentence in bucket["sentences"]:
            if kept >= MAX_EXAMPLES_PER_WORD:
                stats["dropped_cap"] += 1
                continue
            rows.append((hanja, reading, sentence, kept))
            kept += 1
            stats["kept"] += 1

    # Deterministic order: by reading, then hanja, then rank within the word.
    rows.sort(key=lambda r: (r[1], r[0] or "", r[3]))

    header = [
        "-- japanese_example_sentences seed generated from OpenJLPT",
        "-- (https://github.com/evanclan/OpenJLPT, CC BY-SA 4.0).",
        "-- Regenerate with:",
        "--   cd data-raw/openjlpt && python3 generate_japanese_example_sentences_sql.py",
        "-- At most 3 examples per word (rank 0..2); `hanja` is NULL for",
        "-- kana-only words (de-duplicated in Python: SQLite treats NULLs as",
        "-- distinct in PRIMARY KEYs).",
        "-- Split into many INSERT statements: a single giant INSERT can",
        "-- exhaust the WASM heap / SAH-pool journal and fail with SQLITE_IOERR.",
    ]
    body = []
    for hanja, reading, sentence, rank in rows:
        hanja_sql = "NULL" if hanja is None else f"'{sql_escape(hanja)}'"
        body.append(
            f"({hanja_sql}, '{sql_escape(reading)}', "
            f"'{sql_escape(sentence)}', {rank})"
        )

    lines = list(header)
    for i in range(0, len(body), CHUNK_SIZE):
        chunk = body[i : i + CHUNK_SIZE]
        lines.append("INSERT INTO `japanese_example_sentences` VALUES")
        lines.append(",\n".join(chunk))
        lines.append("ON CONFLICT DO NOTHING;")

    os.makedirs(os.path.dirname(output_path), exist_ok=True)
    with open(output_path, "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")

    # ---- Self-validation: re-read and check every schema constraint. ----
    content = open(output_path, encoding="utf-8").read()
    # Group 1 = NULL or the quoted hanja; group 2 = hanja content (without
    # surrounding quotes) when not NULL; group 3 = reading; group 4 =
    # sentence; group 5 = rank (integer 0..2).
    row_re = re.compile(
        r"^\((NULL|'((?:[^']|'')*)'), '((?:[^']|'')*)', "
        r"'((?:[^']|'')*)', ([0-2])\)[,]?$"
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
        hanja = None if m.group(1) == "NULL" else m.group(2).replace("''", "'")
        reading = m.group(3).replace("''", "'")
        sentence = m.group(4).replace("''", "'")
        rank = int(m.group(5))
        if hanja is not None and not hanja:
            errors.append(f"empty hanja string: {line[:80]}")
        if not reading:
            errors.append(f"empty reading for {hanja}: {line[:80]}")
        if not sentence:
            errors.append(f"empty sentence for {hanja}/{reading}")
        pair = (hanja, reading, sentence)
        if pair in seen_pairs:
            errors.append(f"duplicate row: {hanja}/{reading}/{sentence}")
        seen_pairs.add(pair)
        key = (hanja, reading)
        rank_counts.setdefault(key, set()).add(rank)
        seen_words.add(reading)

    if row_count != len(body):
        errors.append(
            f"row count mismatch: wrote {len(body)}, re-read {row_count}"
        )
    for (hanja, reading), ranks in rank_counts.items():
        if ranks != set(range(len(ranks))):
            errors.append(
                f"non-contiguous ranks for {hanja}/{reading}: {sorted(ranks)}"
            )
        if len(ranks) > MAX_EXAMPLES_PER_WORD:
            errors.append(
                f"too many examples for {hanja}/{reading}: {len(ranks)}"
            )

    print(f"wrote {output_path}")
    print(f"  entries read:                {stats['entries']}")
    print(f"  entries with examples:       {stats['entries_with_examples']}")
    print(f"  example elements seen:       {stats['examples_seen']}")
    print(f"  dropped (empty/whitespace):  {stats['dropped_empty']}")
    print(f"  dropped (furigana markup):   {stats['dropped_markup']}")
    print(f"  dropped (duplicate):         {stats['dropped_duplicate']}")
    print(f"  dropped (cap of {MAX_EXAMPLES_PER_WORD}):       {stats['dropped_cap']}")
    print(f"  kept:                        {stats['kept']}")
    print(f"  SQL rows written:             {len(body)}")
    print(f"  unique keys covered:          {len(rank_counts)}")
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