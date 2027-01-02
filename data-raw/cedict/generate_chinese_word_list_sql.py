#!/usr/bin/env python3
"""Convert the CC-CEDICT dictionary into the app's chinese_word_list seed.

Input:  cedict_ts.u8  (CC-CEDICT, https://www.mdbg.net/chinese/dictionary,
        CC BY-SA 4.0)
Output: ../../src/assets/sources/cedict/chinese_word_list.sql

CC-CEDICT rows look like:
    傳統 传统 [chuan2 tong3] /traditional form of 傳統|传统/traditional

Each entry maps onto the app's shared word schema exactly like the Japanese
dictionaries: the headword is hanja, pinyin goes into reading (analogous to
kana), and the English gloss is english.  CC-CEDICT has no part-of-speech
field, so word_type is the empty string (satisfying its NOT NULL constraint),
and it has no frequency data, so priority is NULL for every row.

Dual-script storage
-------------------
CC-CEDICT gives both a traditional and a simplified headword, and the app
wants either script to find the word.  Instead of collapsing the two heads
onto one row (which would make one script unsearchable), each entry is
stored TWICE: once keyed on the traditional head and once keyed on the
simplified head.  The two rows share the same pinyin and the same merged
gloss, so searching either script resolves to the same word.  Entries where
the two heads are identical (the majority) produce a single row.

Aggregation
-----------
The UNIQUE constraint on (source, hanja, reading) would silently drop rows
for headwords that appear with multiple pinyin pronunciations or multiple
script variants (e.g. 參 with simplified 㕘/参/叅/葠/蓡), so glosses are
aggregated here:

- One row per (headword, pinyin) pair, per script.
- Glosses for the same pair are de-duplicated in first-seen order and
  joined with "; ".
- Single quotes are escaped by doubling ('' -> ') for SQL.

Output mirrors the Japanese generator: chunked multi-row INSERTs, re-read
and re-validate before declaring success, non-zero exit on any failure.

Usage:
    python3 generate_chinese_word_list_sql.py
"""
import os
import re
import sys

INPUT = "cedict_ts.u8"
OUTPUT = "../../src/assets/sources/cedict/chinese_word_list.sql"

# Rows per INSERT statement. A single giant INSERT exhausts the WASM heap /
# SAH-pool journal in the browser and fails with SQLITE_IOERR; small
# statements keep per-statement memory bounded.
CHUNK_SIZE = 500
SOURCE = "cedict"

# <traditional> <simplified> [<pinyin>] <english gloss>
ENTRY_RE = re.compile(r"^(\S+)\s+(\S+)\s+\[([^]]+)\]\s+/(.+)/$")


def sql_escape(text: str) -> str:
    """Escape single quotes for SQL string literals."""
    return text.replace("'", "''")


def dedupe(items):
    """De-duplicate a sequence while preserving first-seen order."""
    seen = set()
    out = []
    for item in items:
        if item not in seen:
            seen.add(item)
            out.append(item)
    return out


def main():
    script_dir = os.path.dirname(os.path.abspath(__file__))
    input_path = os.path.join(script_dir, INPUT)
    output_path = os.path.normpath(os.path.join(script_dir, OUTPUT))
    if not os.path.exists(input_path):
        print(f"ERROR: {input_path} not found", file=sys.stderr)
        sys.exit(1)

    # key: (headword, pinyin) -> list of glosses (de-duplicated on write).
    # Each entry contributes its gloss to BOTH its traditional and its
    # simplified headword (same list object when the heads are identical).
    aggregated: dict = {}
    stats = {
        "entries_read": 0,
        "malformed": 0,
        "identical_heads": 0,
        "pairs_emitted": 0,
        "pairs_merged": 0,
    }

    with open(input_path, encoding="utf-8") as f:
        for line_no, line in enumerate(f, 1):
            line = line.strip()
            if not line or line.startswith("#"):
                continue
            match = ENTRY_RE.match(line)
            if not match:
                stats["malformed"] += 1
                print(
                    f"WARNING: malformed line {line_no}: {line[:60]}",
                    file=sys.stderr,
                )
                continue
            stats["entries_read"] += 1
            traditional, simplified, pinyin, english = match.groups()

            heads = [traditional]
            if simplified != traditional:
                heads.append(simplified)
            else:
                stats["identical_heads"] += 1

            for head in heads:
                key = (head, pinyin)
                bucket = aggregated.get(key)
                if bucket is None:
                    stats["pairs_emitted"] += 1
                    bucket = []
                    aggregated[key] = bucket
                else:
                    stats["pairs_merged"] += 1
                if english not in bucket:
                    bucket.append(english)

    # Deterministic order: by headword, then pinyin.
    rows = sorted(aggregated.items(), key=lambda kv: (kv[0][0], kv[0][1]))

    header = [
        "-- chinese_word_list seed generated from CC-CEDICT",
        "-- (https://www.mdbg.net/chinese/dictionary), license CC BY-SA 4.0.",
        "-- Regenerate with:",
        "--   python3 data-raw/cedict/generate_chinese_word_list_sql.py",
        "-- Each entry is stored twice (once per script: traditional and",
        "-- simplified) so either headword finds the word; the two rows",
        "-- share the same pinyin and merged gloss.",
        "-- Split into many INSERT statements: a single giant INSERT can",
        "-- exhaust the WASM heap / SAH-pool journal and fail with SQLITE_IOERR.",
    ]
    body = []
    for (head, pinyin), gloss_list in rows:
        # CEDICT carries no part-of-speech field; empty string satisfies the
        # schema's word_type NOT NULL constraint.
        english = sql_escape("; ".join(gloss_list))
        body.append(
            f"('{sql_escape(head)}', '{sql_escape(pinyin)}', '{english}', "
            f"'', NULL, '{SOURCE}')"
        )

    lines = list(header)
    for i in range(0, len(body), CHUNK_SIZE):
        chunk = body[i : i + CHUNK_SIZE]
        lines.append("INSERT INTO `chinese_word_list` VALUES")
        lines.append(",\n".join(chunk))
        lines.append("ON CONFLICT DO NOTHING;")

    os.makedirs(os.path.dirname(output_path), exist_ok=True)
    with open(output_path, "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")

    # ---- Self-validation: re-read and check every schema constraint. ----
    content = open(output_path, encoding="utf-8").read()
    # Groups 1-4 = hanja, reading, english and word_type, captured WITHOUT
    # the surrounding quotes; group 5 must be the literal NULL (no frequency
    # data); group 6 = source.  Unlike Japanese seeds, Chinese headwords are
    # never NULL, so group 1 is always a quoted string.
    row_re = re.compile(
        r"^\('((?:[^']|'')*)', "
        r"'((?:[^']|'')*)', "
        r"'((?:[^']|'')*)', "
        r"'((?:[^']|'')*)', "
        r"NULL, "
        rf"'{SOURCE}'\)[,]?$"
    )
    errors = []
    seen_pairs = set()
    row_count = 0
    for line in content.split("\n"):
        if not line.startswith("("):
            continue
        m = row_re.match(line)
        if not m:
            errors.append(f"unparseable row: {line[:80]}")
            continue
        row_count += 1
        # Groups are captured WITHOUT the surrounding quotes.
        hanja = m.group(1).replace("''", "'")
        reading = m.group(2).replace("''", "'")
        english = m.group(3)
        if (hanja, reading) in seen_pairs:
            errors.append(f"duplicate pair: {hanja}/{reading}")
        seen_pairs.add((hanja, reading))
        if not reading:
            errors.append(f"empty reading: {hanja}")
        if not english:
            errors.append(f"empty english: {hanja}")

    print(f"wrote {output_path}")
    print(f"  CEDICT entries read:      {stats['entries_read']}")
    print(f"  malformed lines:          {stats['malformed']}")
    print(f"  identical trad/simp heads: {stats['identical_heads']}")
    print(f"  (head, pinyin) pairs:      {stats['pairs_emitted']}")
    print(f"  duplicate pairs merged:    {stats['pairs_merged']}")
    print(f"  SQL rows written:          {len(body)}")
    print(f"  unique (hanja, reading):   {len(seen_pairs)}")
    if errors:
        print(f"\nVALIDATION FAILED ({len(errors)} errors):", file=sys.stderr)
        for e in errors[:20]:
            print(f"  {e}", file=sys.stderr)
        sys.exit(1)
    print("\nvalidation: OK (all rows satisfy UNIQUE + NOT NULL)")


if __name__ == "__main__":
    main()