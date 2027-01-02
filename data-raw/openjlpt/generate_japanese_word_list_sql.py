#!/usr/bin/env python3
"""Convert the OpenJLPT vocabulary JSON into the app's japanese_word_list seed.

Input:  vocab-n5.json … vocab-n1.json  (OpenJLPT, https://github.com/evanclan/OpenJLPT,
        CC BY-SA 4.0)
Output: ../../src/assets/sources/openjlpt/japanese_word_list.sql

The target schema (src/assets/schemas/japanese_word_list.sql) enforces:

  * hanja   text  — NULL for kana-only words (loanwords / native vocabulary)
  * reading text NOT NULL
  * english text NOT NULL
  * word_type text NOT NULL
  * source text NOT NULL
  * PRIMARY KEY (source, hanja, reading, english)
  * UNIQUE (source, hanja, reading)
        -> exactly one row per (source, hanja, reading) triple; every
           English gloss for the pair is aggregated into a single
           "; "-joined string.

Mapping decisions
-----------------
* A word "contains kanji" when any codepoint falls in a CJK ideograph block
  (incl. Extension A/B and the compatibility block). 々 (U+3005) is *not*
  treated as kanji on its own, but every OpenJLPT word containing 々 also
  contains a real ideograph, so the rule is unambiguous.
* hanja  = the surface `word` when it contains kanji, else NULL.
* reading = the word's kana `reading`; for kana-only words the surface form is
  kept verbatim in `reading` (katakana stays katakana, hiragana stays
  hiragana — no normalization), which for those words equals `word`.
* english = the curated top-level `meanings` followed by every sense gloss,
  de-duplicated in first-seen order and "; "-joined. The top-level list is
  kept first because 11 words carry meanings but no per-sense data; dropping
  it would lose those entries entirely.
* word_type = the curated top-level `pos` codes, de-duplicated, sorted and
  "; "-joined; the literal 'unspecified' when the entry has no part of speech
  (mirrors the Korean seed's placeholder).
* priority  = JLPT level mapped to a commonness score: N5 = 500 (most
  common), N4 = 400, N3 = 300, N2 = 200, N1 = 100. When a (hanja, reading)
  pair appears at multiple levels (should not happen in OpenJLPT), the
  highest score wins.

After writing, the output is re-read and re-validated against the UNIQUE and
NOT NULL constraints; the script exits non-zero if anything is off.

Usage:
    python3 generate_japanese_word_list_sql.py
"""
import json
import os
import re
import sys

INPUTS = [(f"vocab-{lvl}.json", lvl) for lvl in ("n5", "n4", "n3", "n2", "n1")]
OUTPUT = "../../src/assets/sources/openjlpt/japanese_word_list.sql"

# JLPT level -> commonness priority (N5 = most common).
LEVEL_PRIORITY = {"n5": 500, "n4": 400, "n3": 300, "n2": 200, "n1": 100}

# CJK ideograph blocks that count as "contains kanji".
KANJI_RANGES = (
    (0x3400, 0x4DBF),    # CJK Unified Ideographs Extension A
    (0x4E00, 0x9FFF),    # CJK Unified Ideographs
    (0xF900, 0xFAFF),    # CJK Compatibility Ideographs
    (0x20000, 0x2A6DF),  # CJK Unified Ideographs Extension B
)

UNSPECIFIED = "unspecified"

# Rows per INSERT statement. Small statements keep per-statement memory
# bounded in the browser's WASM/SAH-pool environment (a single giant INSERT
# can fail with SQLITE_IOERR); this seed is small enough either way.
CHUNK_SIZE = 500


def has_kanji(s: str) -> bool:
    """True if any codepoint of s is a CJK ideograph."""
    return any(
        any(lo <= ord(ch) <= hi for lo, hi in KANJI_RANGES) for ch in s
    )


def clean_text(s: str) -> str:
    """Collapse whitespace and escape single quotes for SQL."""
    s = re.sub(r"\s+", " ", s).strip()
    return s.replace("'", "''")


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
    # key: (hanja or None, reading) -> {"english": [...], "pos": [...], "priority": int}
    aggregated: dict = {}
    stats = {
        "total": 0,
        "kana_only": 0,
        "kanji": 0,
        "skipped_no_english": 0,
        "word_type_unspecified": 0,
    }

    for path, level in INPUTS:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
        for w in data:
            stats["total"] += 1
            word = w["word"]
            reading = w["reading"]

            if has_kanji(word):
                hanja = word
                r = reading
                stats["kanji"] += 1
            else:
                hanja = None
                r = word  # surface form kept verbatim; equals reading here
                stats["kana_only"] += 1

            # english: curated top-level meanings first, then every sense gloss
            glosses = list(w.get("meanings") or [])
            for sense in w.get("senses") or []:
                glosses.extend(sense.get("glosses") or [])
            glosses = dedupe(g for g in glosses if g)
            if not glosses:
                stats["skipped_no_english"] += 1
                continue

            # word_type: curated top-level pos codes
            pos = dedupe(w.get("pos") or [])
            word_type = "; ".join(sorted(pos)) if pos else UNSPECIFIED
            if not pos:
                stats["word_type_unspecified"] += 1

            priority = LEVEL_PRIORITY[level]
            key = (hanja, r)
            bucket = aggregated.get(key)
            if bucket is None:
                bucket = {"english": [], "pos": [], "priority": priority}
                aggregated[key] = bucket
            else:
                # Keep the highest priority if a pair appears at multiple levels.
                bucket["priority"] = max(bucket["priority"], priority)
            for g in glosses:
                if g not in bucket["english"]:
                    bucket["english"].append(g)
            for p in pos:
                if p not in bucket["pos"]:
                    bucket["pos"].append(p)

    # Deterministic order: by priority descending, then reading, then hanja.
    rows = sorted(
        aggregated.items(),
        key=lambda kv: (-kv[1]["priority"], kv[0][1], kv[0][0] or ""),
    )

    header = [
        "-- japanese_word_list seed generated from OpenJLPT",
        "-- (https://github.com/evanclan/OpenJLPT), license CC BY-SA 4.0.",
        "-- Regenerate with:",
        "--   python3 data-raw/openjlpt/generate_japanese_word_list_sql.py",
    ]
    body = []
    for (hanja, reading), bucket in rows:
        hanja_sql = "NULL" if hanja is None else f"'{clean_text(hanja)}'"
        english_sql = clean_text("; ".join(bucket["english"]))
        word_type = "; ".join(sorted(dedupe(bucket["pos"]))) or UNSPECIFIED
        body.append(
            f"({hanja_sql}, '{clean_text(reading)}', '{english_sql}', "
            f"'{word_type}', {bucket['priority']}, 'openjlpt')"
        )
    lines = list(header)
    for i in range(0, len(body), CHUNK_SIZE):
        chunk = body[i : i + CHUNK_SIZE]
        lines.append("INSERT INTO `japanese_word_list` VALUES")
        lines.append(",\n".join(chunk))
        lines.append("ON CONFLICT DO NOTHING;")

    os.makedirs(os.path.dirname(OUTPUT), exist_ok=True)
    with open(OUTPUT, "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")

    # ---- Self-validation: re-read and check every schema constraint. ----
    content = open(OUTPUT, encoding="utf-8").read()
    # Group 1 = hanja (quoted string or NULL); groups 2-4 = reading, english
    # and word_type, captured WITHOUT the surrounding quotes; group 5 =
    # priority; group 6 = source.
    row_re = re.compile(
        r"^\((NULL|'(?:[^']|'')*'), "
        r"'((?:[^']|'')*)', "
        r"'((?:[^']|'')*)', "
        r"'((?:[^']|'')*)', "
        r"(\d+), "
        r"'openjlpt'\)[,]?$"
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
        hanja, reading, english, word_type, priority = (
            m.group(1), m.group(2), m.group(3), m.group(4), m.group(5)
        )
        if hanja != "NULL":
            hanja = hanja[1:-1].replace("''", "'")
            if (hanja, reading) in seen_pairs:
                errors.append(f"duplicate pair: {hanja}/{reading}")
        seen_pairs.add((hanja if hanja != "NULL" else None, reading))
        if not english:
            errors.append(f"empty english: {reading}")
        if not word_type:
            errors.append(f"empty word_type: {reading}")
        if int(priority) < 0:
            errors.append(f"negative priority: {reading}")

    print(f"wrote {OUTPUT}")
    print(f"  words read:               {stats['total']}")
    print(f"  with kanji (hanja kept):  {stats['kanji']}")
    print(f"  kana-only (hanja NULL):   {stats['kana_only']}")
    print(f"  skipped (no English):     {stats['skipped_no_english']}")
    print(f"  word_type unspecified:    {stats['word_type_unspecified']}")
    print(f"  SQL rows written:         {row_count}")
    print(f"  unique (hanja,reading):   {len(seen_pairs)}")
    if errors:
        print(f"\nVALIDATION FAILED ({len(errors)} errors):", file=sys.stderr)
        for e in errors[:20]:
            print(f"  {e}", file=sys.stderr)
        sys.exit(1)
    print("\nvalidation: OK (all rows satisfy UNIQUE + NOT NULL)")


if __name__ == "__main__":
    main()