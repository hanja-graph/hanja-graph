#!/usr/bin/env python3
"""Convert krdict.jsonl into the app's word_list SQL seed file.

Input:  krdict.jsonl (see extract_krdict.py)
Output: ../../src/assets/sources/krdict/word_list.sql

The target schema (src/assets/schemas/word_list.sql) enforces:

  * PRIMARY KEY (source, hanja, hangul, english)
  * UNIQUE (source, hanja, hangul)
        -> exactly one row per (source, hanja, hangul) triple; all English
           glosses for a pair are aggregated into a single "; "-joined
           string.
  * CHECK (LENGTH(hanja) = LENGTH(hangul) OR hanja IS NULL)
        -> origin strings whose character count does not match the headword
           are demoted to hanja-NULL rows (the word + English are kept).
  * english NOT NULL
        -> entries without any English gloss are skipped.
  * source NOT NULL
        -> every row is emitted with source = 'krdict'.

The origin field is kept as `hanja` only when it consists purely of CJK
ideographs. Latin-script origins ("chess", "←Czech"), variant lists
("靑瓷/靑磁") and forms with Hangul suffixes ("森嚴하다") are demoted to
hanja-NULL rows.

After writing, the output is re-read and re-validated against all three
constraints; the script exits non-zero if anything is off.

Usage:
    python3 generate_word_list_sql.py
"""
import json
import re
import sys
import unicodedata

INPUT = "krdict.jsonl"
OUTPUT = "../../src/assets/sources/krdict/word_list.sql"

# CJK ideograph blocks that count as valid hanja.
HANJA_RANGES = (
    (0x3400, 0x4DBF),    # CJK Unified Ideographs Extension A
    (0x4E00, 0x9FFF),    # CJK Unified Ideographs
    (0xF900, 0xFAFF),    # CJK Compatibility Ideographs
    (0x20000, 0x2A6DF),  # CJK Unified Ideographs Extension B
)


def is_pure_hanja(s: str) -> bool:
    """True if every codepoint of s is a CJK ideograph."""
    if not s:
        return False
    return all(
        any(lo <= ord(ch) <= hi for lo, hi in HANJA_RANGES) for ch in s
    )


def clean_text(s: str) -> str:
    """Collapse whitespace and escape single quotes for SQL."""
    s = re.sub(r"\s+", " ", s).strip()
    return s.replace("'", "''")


def main():
    # key: (hanja or None, hangul) -> ordered list of English glosses
    aggregated: dict = {}
    stats = {
        "total": 0,
        "skipped_grammar": 0,
        "skipped_no_english": 0,
        "skipped_no_english_with_hanja": 0,
        "hanja_kept": 0,
        "demoted_length_mismatch": 0,
        "demoted_non_hanja_origin": 0,
        "hangul_only": 0,
    }

    with open(INPUT, encoding="utf-8") as f:
        for line in f:
            rec = json.loads(line)
            stats["total"] += 1
            # 문법‧표현 (grammar/expressions) are conjugated patterns such as
            # "-ㄴ 것 같다", never vocabulary; none of them carry hanja, so
            # dropping them loses nothing and removes the noise.
            if rec.get("word_unit") == "문법‧표현":
                stats["skipped_grammar"] += 1
                continue
            word = unicodedata.normalize("NFC", rec["word"].strip())
            origin = rec["hanja"]
            origin = (
                unicodedata.normalize("NFC", origin.strip()) if origin else None
            )

            english = []
            for eq in rec["english"]:
                gloss = eq["lemma"] or eq["definition"]
                if gloss:
                    english.append(gloss)
            if not english:
                stats["skipped_no_english"] += 1
                if origin:
                    stats["skipped_no_english_with_hanja"] += 1
                continue

            hanja = None
            if origin:
                if not is_pure_hanja(origin):
                    stats["demoted_non_hanja_origin"] += 1
                elif len(origin) != len(word):
                    stats["demoted_length_mismatch"] += 1
                else:
                    hanja = origin
                    stats["hanja_kept"] += 1
            else:
                stats["hangul_only"] += 1

            key = (hanja, word)
            glosses = aggregated.setdefault(key, [])
            for gloss in english:
                if gloss not in glosses:
                    glosses.append(gloss)

    # Deterministic order: by hangul, then hanja.
    rows = sorted(
        aggregated.items(), key=lambda kv: (kv[0][1], kv[0][0] or "")
    )

    lines = [
        "-- word_list seed generated from 한국어기초사전 (krdict.korean.go.kr),",
        "-- snapshot 2026-12-19; license CC BY-SA 2.0 KR.",
        "-- Regenerate with: python3 data-raw/krdict/generate_word_list_sql.py",
        "INSERT INTO `word_list` VALUES",
    ]
    body = []
    for (hanja, hangul), glosses in rows:
        hanja_sql = "NULL" if hanja is None else f"'{clean_text(hanja)}'"
        english_sql = clean_text("; ".join(glosses))
        body.append(
            f"({hanja_sql}, '{clean_text(hangul)}', '{english_sql}', "
            f"'unspecified', 'krdict')"
        )
    lines.append(",\n".join(body))
    lines.append("ON CONFLICT DO NOTHING;")

    with open(OUTPUT, "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")

    # ---- Self-validation: re-read and check every schema constraint. ----
    content = open(OUTPUT, encoding="utf-8").read()
    # Group 1 = hanja (quoted string or NULL); groups 2-3 = hangul and
    # english, captured WITHOUT the surrounding quotes; group 4 = source.
    row_re = re.compile(
        r"^\((NULL|'(?:[^']|'')*'), "
        r"'((?:[^']|'')*)', "
        r"'((?:[^']|'')*)', "
        r"'unspecified', "
        r"'krdict'\)[,]?$"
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
        hanja, hangul, english = m.group(1), m.group(2), m.group(3)
        if hanja != "NULL":
            hanja = hanja[1:-1].replace("''", "'")
            hangul = hangul.replace("''", "'")
            if len(hanja) != len(hangul):
                errors.append(
                    f"length mismatch: {hanja}/{hangul}"
                )
            if (hanja, hangul) in seen_pairs:
                errors.append(f"duplicate pair: {hanja}/{hangul}")
            seen_pairs.add((hanja, hangul))
        if not english:
            errors.append(f"empty english: {hangul}")

    print(f"wrote {OUTPUT}")
    print(f"  entries read:            {stats['total']}")
    print(f"  skipped (grammar/표현):  {stats['skipped_grammar']}")
    print(f"  skipped (no English):    {stats['skipped_no_english']} "
          f"({stats['skipped_no_english_with_hanja']} of them had hanja)")
    print(f"  hanja kept:              {stats['hanja_kept']}")
    print(f"  demoted (non-hanja):     {stats['demoted_non_hanja_origin']}")
    print(f"  demoted (length):        {stats['demoted_length_mismatch']}")
    print(f"  hangul-only entries:     {stats['hangul_only']}")
    print(f"  SQL rows written:        {row_count}")
    print(f"  unique (hanja,hangul):   {len(seen_pairs)}")
    if errors:
        print(f"\nVALIDATION FAILED ({len(errors)} errors):", file=sys.stderr)
        for e in errors[:20]:
            print(f"  {e}", file=sys.stderr)
        sys.exit(1)
    print("\nvalidation: OK (all rows satisfy UNIQUE + LENGTH + NOT NULL)")


if __name__ == "__main__":
    main()