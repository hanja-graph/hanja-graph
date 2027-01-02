#!/usr/bin/env python3
"""Build the vietnamese_example_sentences seed from wiktextract + Tatoeba.

Inputs:
  vi-extract.jsonl.gz        wiktextract Vietnamese dump (multilingual —
                             records must be filtered on lang_code == "vi")
                             https://kaikki.org/dictionary/Vietnamese/
                             License: CC BY-SA 4.0 (Wiktionary)
  ../tatoeba/vie_sentences.tsv.bz2
                             Tatoeba Vietnamese (vie) sentences, fills gaps
                             License: CC BY 2.0 / CDAs for the corpus
  ../../src/assets/sources/tudien/vietnamese_word_list.sql
                             the shipped word-list seed — defines the set of
                             readings (reading column) the app can look up
Output: ../../src/assets/sources/wiktextract/vietnamese_example_sentences.sql

Join rules (as approved):
  * wiktextract's `word` is the Latin-script surface form (the Hán-Việt
    reading), so it joins against the word list's `reading` column;
  * a reading maps to potentially several hanja (4,112 readings have >1),
    so a matched reading's sentences are fanned out to every
    (hanja, reading) pair the word list knows, keeping the lookup unambiguous
    for whichever hanja the user opened;
  * word-list rows with an empty reading (30,394 of them) cannot be joined
    and simply get no examples — that is expected, not an error;
  * wiktextract wins; Tatoeba only fills readings wiktextract did not cover;
  * NO script filter: Vietnamese is legitimately written in the Latin
    script, so every sentence is kept.

Selection rules:
  * duplicates (same sentence text for the same reading) are dropped;
  * at most 3 examples per (hanja, reading) pair, numbered 0..2 in `rank`.

Whitespace inside a sentence is collapsed to single spaces so every row
stays on one line (the shipped SQL is validated line-by-line by a Vitest
test).

Output mirrors the krdict generator: chunked multi-row INSERTs (a single
giant INSERT exhausts the WASM heap / SAH-pool journal in the browser and
fails with SQLITE_IOERR), re-read and re-validate before declaring
success, non-zero exit on any failure.

Usage:
    python3 generate_vietnamese_example_sentences_sql.py
"""
import bz2
import gzip
import json
import os
import re
import sys

WIKT_EXTRACT = "vi-extract.jsonl.gz"
TATOEBA = "../tatoeba/vie_sentences.tsv.bz2"
WORD_LIST = "../../src/assets/sources/tudien/vietnamese_word_list.sql"
OUTPUT = "../../src/assets/sources/wiktextract/vietnamese_example_sentences.sql"

# Rows per INSERT statement. A single giant INSERT exhausts the WASM heap /
# SAH-pool journal in the browser and fails with SQLITE_IOERR; small
# statements keep per-statement memory bounded.
CHUNK_SIZE = 500

MAX_EXAMPLES_PER_WORD = 3

# Tatoeba join: a reading is "in" a sentence when it appears as a contiguous
# substring. Enumerating lengths 1..MAX_HEAD_LEN is exact for readings up to
# that length; longer readings simply get no Tatoeba examples (wiktextract
# still covers them via exact match).
MAX_HEAD_LEN = 6

# First two columns of a shipped word-list row: (hanja, reading).
WORD_ROW_RE = re.compile(r"^\('((?:[^']|'')*)', '((?:[^']|'')*)',")


def sql_escape(text: str) -> str:
    """Escape single quotes for SQL string literals."""
    return text.replace("'", "''")


def normalize(text: str) -> str:
    """Collapse whitespace runs to single spaces and strip the ends."""
    return " ".join(text.split())


def parse_word_list(path):
    """Return {reading: ordered unique hanja} from a word-list seed.

    Rows with an empty reading cannot be joined and are skipped (expected:
    the vi word list has ~30k such rows).
    """
    readings = {}
    with open(path, encoding="utf-8") as f:
        for line in f:
            if not line.startswith("("):
                continue
            m = WORD_ROW_RE.match(line)
            if not m:
                continue
            hanja = m.group(1).replace("''", "'")
            reading = m.group(2).replace("''", "'")
            if not hanja or not reading:
                continue
            hanjas = readings.setdefault(reading, [])
            if hanja not in hanjas:
                hanjas.append(hanja)
    return readings


def wiktextract_examples(path):
    """Yield (word, [example texts]) for Vietnamese entries with examples.

    The dump is multilingual: filter on lang_code and skip redirects.
    """
    with gzip.open(path, "rt", encoding="utf-8") as f:
        for line in f:
            try:
                obj = json.loads(line)
            except json.JSONDecodeError:
                continue
            if obj.get("lang_code") != "vi":
                continue
            if obj.get("redirect"):
                continue
            word = obj.get("word")
            if not word:
                continue
            texts = []
            for sense in obj.get("senses") or []:
                for ex in sense.get("examples") or []:
                    text = ex.get("text")
                    if text:
                        texts.append(text)
            if texts:
                yield word, texts


def tatoeba_sentences(path):
    """Yield the sentence text of each Tatoeba TSV line."""
    with bz2.open(path, "rt", encoding="utf-8") as f:
        for line in f:
            parts = line.rstrip("\n").split("\t")
            if len(parts) >= 3:
                yield parts[2]


def main():
    script_dir = os.path.dirname(os.path.abspath(__file__))
    output_path = os.path.normpath(os.path.join(script_dir, OUTPUT))

    readings = parse_word_list(
        os.path.normpath(os.path.join(script_dir, WORD_LIST))
    )
    if not readings:
        print(f"ERROR: no readings parsed from {WORD_LIST}", file=sys.stderr)
        sys.exit(1)

    stats = {
        "wikt_entries_with_examples": 0,
        "wikt_examples_seen": 0,
        "wikt_dropped_empty": 0,
        "wikt_dropped_duplicate": 0,
        "wikt_dropped_no_wordlist": 0,
        "wikt_readings_matched": 0,
        "tatoeba_sentences": 0,
        "tatoeba_dropped_empty": 0,
        "tatoeba_readings_matched": 0,
        "dropped_cap": 0,
    }

    # reading -> ordered unique sentences (wiktextract pass)
    wikt_examples: dict = {}
    wikt_seen: dict = {}
    for word, texts in wiktextract_examples(
        os.path.normpath(os.path.join(script_dir, WIKT_EXTRACT))
    ):
        stats["wikt_entries_with_examples"] += 1
        if word not in readings:
            stats["wikt_dropped_no_wordlist"] += 1
            continue
        stats["wikt_readings_matched"] += 1
        seen = wikt_seen.setdefault(word, set())
        bucket = wikt_examples.setdefault(word, [])
        for text in texts:
            stats["wikt_examples_seen"] += 1
            sentence = normalize(text)
            if not sentence:
                stats["wikt_dropped_empty"] += 1
                continue
            if sentence in seen:
                stats["wikt_dropped_duplicate"] += 1
                continue
            seen.add(sentence)
            bucket.append(sentence)

    # Tatoeba pass: only fill readings wiktextract did not cover.
    remaining = {r for r in readings if r not in wikt_examples}
    tatoeba_examples: dict = {}
    tatoeba_seen: dict = {}
    for sentence in tatoeba_sentences(
        os.path.normpath(os.path.join(script_dir, TATOEBA))
    ):
        stats["tatoeba_sentences"] += 1
        sentence = normalize(sentence)
        if not sentence:
            stats["tatoeba_dropped_empty"] += 1
            continue
        n = len(sentence)
        for length in range(1, MAX_HEAD_LEN + 1):
            for start in range(0, n - length + 1):
                candidate = sentence[start : start + length]
                if candidate not in remaining:
                    continue
                seen = tatoeba_seen.setdefault(candidate, set())
                if sentence in seen:
                    continue
                seen.add(sentence)
                tatoeba_examples.setdefault(candidate, []).append(sentence)
    stats["tatoeba_readings_matched"] = len(tatoeba_examples)

    # Build rows: fan each reading's sentences out to every (hanja, reading)
    # pair the word list knows.
    rows = []  # (hanja, reading, sentence, rank)
    all_readings = sorted(set(wikt_examples) | set(tatoeba_examples))
    for reading in all_readings:
        sentences = list(wikt_examples.get(reading, []))
        seen = set(sentences)
        for sentence in tatoeba_examples.get(reading, []):
            if sentence not in seen:
                seen.add(sentence)
                sentences.append(sentence)
        kept = 0
        for sentence in sentences:
            if kept >= MAX_EXAMPLES_PER_WORD:
                stats["dropped_cap"] += 1
                continue
            for hanja in readings[reading]:
                rows.append((hanja, reading, sentence, kept))
            kept += 1

    # Deterministic order: by hanja, then reading, then rank.
    rows.sort(key=lambda r: (r[0], r[1], r[3]))

    header = [
        "-- vietnamese_example_sentences seed generated from wiktextract",
        "-- (Wiktionary, CC BY-SA 4.0) filled with Tatoeba (CC BY 2.0).",
        "-- Regenerate with:",
        "--   cd data-raw/wiktextract && python3 generate_vietnamese_example_sentences_sql.py",
        "-- Sentences are fanned out to every (hanja, reading) pair of the",
        "-- reading; at most 3 examples per pair (rank 0..2).",
        "-- Split into many INSERT statements: a single giant INSERT can",
        "-- exhaust the WASM heap / SAH-pool journal and fail with SQLITE_IOERR.",
    ]
    body = []
    for hanja, reading, sentence, rank in rows:
        body.append(
            f"('{sql_escape(hanja)}', '{sql_escape(reading)}', "
            f"'{sql_escape(sentence)}', {rank})"
        )

    lines = list(header)
    for i in range(0, len(body), CHUNK_SIZE):
        chunk = body[i : i + CHUNK_SIZE]
        lines.append("INSERT INTO `vietnamese_example_sentences` VALUES")
        lines.append(",\n".join(chunk))
        lines.append("ON CONFLICT DO NOTHING;")

    os.makedirs(os.path.dirname(output_path), exist_ok=True)
    with open(output_path, "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")

    # ---- Self-validation: re-read and check every schema constraint. ----
    content = open(output_path, encoding="utf-8").read()
    # Groups 1-3 = hanja, reading, sentence captured WITHOUT the surrounding
    # quotes; group 4 = rank (integer 0..2).
    row_re = re.compile(
        r"^\('((?:[^']|'')*)', '((?:[^']|'')*)', "
        r"'((?:[^']|'')*)', ([0-2])\)[,]?$"
    )
    errors = []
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
        hanja = m.group(1).replace("''", "'")
        reading = m.group(2).replace("''", "'")
        sentence = m.group(3).replace("''", "'")
        rank = int(m.group(4))
        if not hanja:
            errors.append(f"empty headword: {line[:80]}")
        if not reading:
            errors.append(f"empty reading for {hanja}")
        if not sentence:
            errors.append(f"empty sentence for {hanja}/{reading}")
        pair = (hanja, reading, sentence)
        if pair in seen_pairs:
            errors.append(f"duplicate row: {hanja}/{reading}/{sentence}")
        seen_pairs.add(pair)
        key = (hanja, reading)
        rank_counts.setdefault(key, set()).add(rank)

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
    print(f"  word-list readings:           {len(readings)}")
    print(f"  wiktextract entries w/ ex.:   {stats['wikt_entries_with_examples']}")
    print(f"  wiktextract examples seen:    {stats['wikt_examples_seen']}")
    print(f"  wiktextract dropped (empty):  {stats['wikt_dropped_empty']}")
    print(f"  wiktextract dropped (dup):    {stats['wikt_dropped_duplicate']}")
    print(f"  wiktextract dropped (no word-list entry): {stats['wikt_dropped_no_wordlist']}")
    print(f"  wiktextract readings matched: {stats['wikt_readings_matched']}")
    print(f"  Tatoeba sentences read:       {stats['tatoeba_sentences']}")
    print(f"  Tatoeba dropped (empty):      {stats['tatoeba_dropped_empty']}")
    print(f"  Tatoeba readings matched:     {stats['tatoeba_readings_matched']}")
    print(f"  dropped (cap of {MAX_EXAMPLES_PER_WORD}):       {stats['dropped_cap']}")
    print(f"  SQL rows written:             {len(body)}")
    print(f"  unique (hanja, reading) keys: {len(rank_counts)}")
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