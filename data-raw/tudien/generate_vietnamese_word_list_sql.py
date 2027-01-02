#!/usr/bin/env python3
"""Convert the tudien TrungViet dictionary into the app's vietnamese_word_list seed.

Inputs (all raw sources, parsed here — NOT the generated SQL seeds):
    tv-small.tab.bz2        tudien TrungViet (CC0), a plain TSV despite the
                            extension: each line is ``headword<TAB>body``.
    ../cedict/cedict_ts.u8  CC-CEDICT (CC BY-SA 4.0), used ONLY to supply the
                            English gloss for each word via a join.
    ../../Unihan/Unihan_Readings.txt
                            Unihan (Unicode License), used ONLY to derive a
                            reading for words that lack one, by concatenating
                            the per-character ``kVietnamese`` readings.

Output:
    ../../src/assets/sources/tudien/vietnamese_word_list.sql

Row shape (mirrors chinese_word_list):
    (hanja, reading, english, word_type, priority, source)

  hanja      the pure-hanja headword.  Entries whose headword contains
             punctuation (proverbs such as ``路见不平，拔刀相助``) are dropped;
             only headwords made entirely of CJK ideographs are kept.
  reading    the word's Hán Việt reading, in priority order:
               1. the explicit reading tudien gives (the ``<b>…</b>`` span that
                  follows the pinyin);
               2. otherwise, reconstructed by concatenating the per-character
                  Unihan ``kVietnamese`` readings (space-separated, and taking
                  the first reading when a character lists several);
               3. otherwise the empty string.
  english    the CC-CEDICT English gloss for the (headword, pinyin) pair,
             de-duplicated and joined with "; ".  Empty when CEDICT has no
             matching entry (mostly archaic / literary words).
  word_type  empty string (tudien has no part-of-speech field; this satisfies
             the NOT NULL constraint).
  priority   NULL (tudien carries no frequency data).
  source     "tudien".

Empty reading / english are deliberately allowed: headwords are unique, so no
row can collide on the PRIMARY KEY or the UC_HanjaReading UNIQUE constraint.

Output mirrors the Chinese generator: chunked multi-row INSERTs (a single giant
INSERT exhausts the WASM heap / SAH-pool journal in the browser and fails with
SQLITE_IOERR), re-read and re-validate before declaring success, non-zero exit
on any failure.

Usage:
    python3 generate_vietnamese_word_list_sql.py
"""
import os
import re
import sys
import unicodedata

TUDIEN_INPUT = "tv-small.tab.bz2"
CEDICT_INPUT = "../cedict/cedict_ts.u8"
UNIHAN_INPUT = "../../Unihan/Unihan_Readings.txt"
OUTPUT = "../../src/assets/sources/tudien/vietnamese_word_list.sql"

# Rows per INSERT statement. A single giant INSERT exhausts the WASM heap /
# SAH-pool journal in the browser and fails with SQLITE_IOERR; small
# statements keep per-statement memory bounded.
CHUNK_SIZE = 500
SOURCE = "tudien"

# <traditional> <simplified> [<pinyin>] <english gloss>
CEDICT_ENTRY_RE = re.compile(r"^(\S+)\s+(\S+)\s+\[([^]]+)\]\s+/(.+)/$")

# The explicit reading is the whole of the second <br> segment wrapped in a
# single <b>…</b> span. Numbered definitions look like "<b>1</b> definition"
# and are therefore NOT matched (they do not end with </b>).
EXPLICIT_READING_RE = re.compile(r"^<b>(.+)</b>$")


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


def is_pure_hanja(headword: str) -> bool:
    """True iff every character is a CJK ideograph (no punctuation/latin)."""
    for c in headword:
        cp = ord(c)
        in_ext_a = 0x3400 <= cp <= 0x4DBF
        in_uro = 0x4E00 <= cp <= 0x9FFF
        if not (in_ext_a or in_uro):
            return False
    return True


def normalize_pinyin(pinyin: str) -> str:
    """Lowercase a‑z‑only join key for a pinyin string.

    Strips tone marks (NFD + drop combining marks), tone numbers, spaces and
    punctuation, keeping only ASCII letters.  This makes CC‑CEDICT's tone‑
    numbered pinyin (``tong1 zhi1``, ``u:`` for ü) match tudien's tone‑marked
    pinyin (``tōngzhī``, precomposed ``ǚ``): both reduce to the same letters.
    """
    decomposed = unicodedata.normalize("NFD", pinyin)
    stripped = "".join(
        c for c in decomposed if unicodedata.category(c) != "Mn"
    )
    return "".join(c for c in stripped.lower() if "a" <= c <= "z")


def load_cedict_glosses(cedict_path):
    """Build (headword, normalized pinyin) -> list of English glosses."""
    glosses: dict = {}
    entries = 0
    with open(cedict_path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#"):
                continue
            match = CEDICT_ENTRY_RE.match(line)
            if not match:
                continue
            traditional, simplified, pinyin, english = match.groups()
            entries += 1
            key_pinyin = normalize_pinyin(pinyin)
            for head in {traditional, simplified}:
                bucket = glosses.setdefault((head, key_pinyin), [])
                if english not in bucket:
                    bucket.append(english)
    return glosses, entries


def load_k_vietnamese(unihan_path):
    """Build codepoint -> first kVietnamese reading (space-separated list)."""
    readings: dict = {}
    with open(unihan_path, encoding="utf-8") as f:
        for line in f:
            if line.startswith("#") or "\t" not in line:
                continue
            parts = line.rstrip("\n").split("\t")
            if len(parts) < 3 or parts[1] != "kVietnamese":
                continue
            codepoint = int(parts[0].replace("U+", "", 16), 16)
            value = parts[2].strip()
            if value:
                readings[codepoint] = value.split()[0]
    return readings


def main():
    script_dir = os.path.dirname(os.path.abspath(__file__))
    tudien_path = os.path.join(script_dir, TUDIEN_INPUT)
    cedict_path = os.path.normpath(os.path.join(script_dir, CEDICT_INPUT))
    unihan_path = os.path.normpath(os.path.join(script_dir, UNIHAN_INPUT))
    output_path = os.path.normpath(os.path.join(script_dir, OUTPUT))

    for path in (tudien_path, cedict_path, unihan_path):
        if not os.path.exists(path):
            print(f"ERROR: {path} not found", file=sys.stderr)
            sys.exit(1)

    cedict_glosses, cedict_entries = load_cedict_glosses(cedict_path)
    k_vietnamese = load_k_vietnamese(unihan_path)

    stats = {
        "lines_read": 0,
        "pure_hanja": 0,
        "dropped_punctuation": 0,
        "explicit_reading": 0,
        "derived_reading": 0,
        "empty_reading": 0,
        "cedict_matched": 0,
        "cedict_unmatched": 0,
    }
    rows = []  # (headword, reading, english)

    with open(tudien_path, encoding="utf-8") as f:
        for line_no, line in enumerate(f, 1):
            line = line.rstrip("\n")
            if not line.strip():
                continue
            parts = line.split("\t")
            if len(parts) != 2:
                print(
                    f"WARNING: malformed line {line_no}: {line[:60]!r}",
                    file=sys.stderr,
                )
                continue
            stats["lines_read"] += 1
            headword, body = parts

            if not is_pure_hanja(headword):
                stats["dropped_punctuation"] += 1
                continue
            stats["pure_hanja"] += 1

            # --- reading: explicit -> derived -> empty -------------------
            segments = body.split("<br>")
            reading = ""
            if len(segments) >= 2:
                match = EXPLICIT_READING_RE.match(segments[1])
                if match:
                    reading = match.group(1)
                    stats["explicit_reading"] += 1
            if not reading:
                # Derive by concatenating per-character kVietnamese readings.
                # Only derivable when EVERY character has a reading; the first
                # listed reading is used when a character has several.
                if all(ord(c) in k_vietnamese for c in headword):
                    reading = " ".join(
                        k_vietnamese[ord(c)] for c in headword
                    )
                    stats["derived_reading"] += 1
                else:
                    stats["empty_reading"] += 1

            # --- english: CC-CEDICT join ---------------------------------
            pinyin = segments[0]
            english = ""
            key_pinyin = normalize_pinyin(pinyin)
            if key_pinyin:
                gloss_list = cedict_glosses.get((headword, key_pinyin))
                if gloss_list:
                    english = "; ".join(gloss_list)
                    stats["cedict_matched"] += 1
                else:
                    stats["cedict_unmatched"] += 1
            else:
                stats["cedict_unmatched"] += 1

            rows.append((headword, reading, english))

    # Deterministic order: by headword (headwords are unique).
    rows.sort(key=lambda r: r[0])

    header = [
        "-- vietnamese_word_list seed generated from the tudien TrungViet",
        "-- dictionary (CC0), joined with CC-CEDICT for English glosses and",
        "-- Unihan kVietnamese to derive readings.  Regenerate with:",
        "--   python3 data-raw/tudien/generate_vietnamese_word_list_sql.py",
        "-- Split into many INSERT statements: a single giant INSERT can",
        "-- exhaust the WASM heap / SAH-pool journal and fail with SQLITE_IOERR.",
    ]
    body = []
    for headword, reading, english in rows:
        body.append(
            f"('{sql_escape(headword)}', '{sql_escape(reading)}', "
            f"'{sql_escape(english)}', '', NULL, '{SOURCE}')"
        )

    lines = list(header)
    for i in range(0, len(body), CHUNK_SIZE):
        chunk = body[i : i + CHUNK_SIZE]
        lines.append("INSERT INTO `vietnamese_word_list` VALUES")
        lines.append(",\n".join(chunk))
        lines.append("ON CONFLICT DO NOTHING;")

    os.makedirs(os.path.dirname(output_path), exist_ok=True)
    with open(output_path, "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")

    # ---- Self-validation: re-read and check every schema constraint. ----
    content = open(output_path, encoding="utf-8").read()
    # Groups 1-4 = hanja, reading, english, word_type captured WITHOUT the
    # surrounding quotes; group 5 must be the literal NULL (no frequency
    # data); group 6 = source.  Unlike the Chinese validator, empty reading
    # and empty english are ALLOWED here (headwords are unique, so neither can
    # collide on the PK or the UNIQUE constraint).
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
        hanja = m.group(1).replace("''", "'")
        reading = m.group(2)
        if (hanja, reading) in seen_pairs:
            errors.append(f"duplicate pair: {hanja}/{reading}")
        seen_pairs.add((hanja, reading))

    if row_count != len(body):
        errors.append(
            f"row count mismatch: wrote {len(body)}, re-read {row_count}"
        )

    print(f"wrote {output_path}")
    print(f"  tudien lines read:         {stats['lines_read']}")
    print(f"  pure-hanja kept:           {stats['pure_hanja']}")
    print(f"  dropped (punctuation):     {stats['dropped_punctuation']}")
    print(f"  explicit reading:          {stats['explicit_reading']}")
    print(f"  derived reading:           {stats['derived_reading']}")
    print(f"  empty reading:             {stats['empty_reading']}")
    print(f"  CEDICT gloss matched:      {stats['cedict_matched']}")
    print(f"  CEDICT gloss unmatched:    {stats['cedict_unmatched']}")
    print(f"  CEDICT entries read:       {cedict_entries}")
    print(f"  SQL rows written:          {len(body)}")
    print(f"  unique (hanja, reading):   {len(seen_pairs)}")
    if errors:
        print(
            f"\nVALIDATION FAILED ({len(errors)} errors):", file=sys.stderr
        )
        for e in errors[:20]:
            print(f"  {e}", file=sys.stderr)
        sys.exit(1)
    print("\nvalidation: OK (all rows satisfy UNIQUE + NOT NULL)")


if __name__ == "__main__":
    main()