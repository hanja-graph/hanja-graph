#!/usr/bin/env python3
"""Convert the JMdict XML into the app's japanese_word_list seed.

Input:  JMdict_e.xml  (JMdict/EDRDG, http://www.edrdg.org/jmdict/edict.html,
        CC BY-SA 4.0, copyright James William BREEN & EDRDG)
Output: ../../src/assets/sources/jmdict/japanese_word_list.sql

All entries are included (~336k unique (hanja, reading) pairs).  Each row
carries a `priority` integer (higher = more common) computed from the
ke_pri/re_pri frequency markers.

The target schema (src/assets/schemas/japanese_word_list.sql) enforces:

  * hanja    text  — NULL for kana-only words (no <k_ele> in the entry)
  * reading  text NOT NULL
  * english  text NOT NULL
  * word_type text NOT NULL
  * priority integer NOT NULL DEFAULT 0
  * source text NOT NULL
  * PRIMARY KEY (source, hanja, reading, english)
  * UNIQUE (source, hanja, reading)
        -> exactly one row per (source, hanja, reading) triple; every
           English gloss and part-of-speech code for the pair is
           aggregated into single "; "-joined strings.

Mapping decisions
-----------------
* Each <k_ele>/<r_ele> pair is a valid reading of the word, so every
  (keb, reb) cross-product pair is emitted; entries are then aggregated on
  the UNIQUE (hanja, reading) key, merging glosses and pos across entries
  that share the same pair.
* hanja    = the <keb> text when the entry has a kanji element, else NULL.
* reading  = the <reb> text verbatim (katakana stays katakana, hiragana
  stays hiragana — no normalization).
* english  = every <gloss> of every <sense> (g_type attribute ignored),
  de-duplicated in first-seen order and "; "-joined.
* word_type = the union of <pos> codes across all senses, sorted and
  "; "-joined.  pos values are stored as the entity *name* (e.g. "n"
  from "&n;"), never the long entity value.  The literal 'unspecified'
  when an entry has no part of speech.
* priority = the maximum weight across all ke_pri/re_pri markers:
    ichi1=100, news1=90, spec1=80, gai1=70,
    ichi2=60, news2=50, spec2=40, gai2=30,
    nf01–nf48=20 (fixed), none=0.

ElementTree cannot parse this file (the internal DTD references thousands
of undefined entities), so the XML is parsed with regular expressions —
safe here because glosses and readings contain no markup.

After writing, the output is re-read and re-validated against the UNIQUE
and NOT NULL constraints; the script exits non-zero if anything is off.

Usage:
    python3 generate_japanese_word_list_sql.py
"""
import os
import re
import sys

INPUT = "JMdict_e.xml"
OUTPUT = "../../src/assets/sources/jmdict/japanese_word_list.sql"

# Priority marker weights (higher = more common).
MARKER_WEIGHTS = {
    "ichi1": 100,
    "news1": 90,
    "spec1": 80,
    "gai1": 70,
    "ichi2": 60,
    "news2": 50,
    "spec2": 40,
    "gai2": 30,
}
# nf01–nf48 are frequency-bucket markers; all get a fixed medium weight.
NF_WEIGHT = 20

UNSPECIFIED = "unspecified"

# Rows per INSERT statement. A single giant INSERT (~31 MB for full JMdict)
# exhausts the WASM heap / SAH-pool journal in the browser and fails with
# SQLITE_IOERR; small statements keep per-statement memory bounded.
CHUNK_SIZE = 500


def compute_priority(entry: str) -> int:
    """Return the highest priority weight from ke_pri/re_pri markers."""
    markers = re.findall(
        r"<(?:ke_pri|re_pri)>([^<]*)</(?:ke_pri|re_pri)>", entry
    )
    best = 0
    for m in markers:
        if m in MARKER_WEIGHTS:
            best = max(best, MARKER_WEIGHTS[m])
        elif re.match(r"nf\d{2}$", m):
            best = max(best, NF_WEIGHT)
    return best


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
    with open(INPUT, encoding="utf-8") as f:
        data = f.read()

    entries = re.findall(r"<entry>.*?</entry>", data, re.DOTALL)

    # key: (hanja or None, reading) -> {"english": [...], "pos": [...], "priority": int}
    aggregated: dict = {}
    stats = {
        "entries_total": 0,
        "pairs_emitted": 0,
        "pairs_duplicate": 0,
        "rows_written": 0,
        "kana_only": 0,
        "word_type_unspecified": 0,
        "skipped_no_english": 0,
        "skipped_no_reading": 0,
    }

    for entry in entries:
        stats["entries_total"] += 1

        priority = compute_priority(entry)

        readings = re.findall(r"<reb>([^<]*)</reb>", entry)
        kanjis = re.findall(r"<keb>([^<]*)</keb>", entry)
        if not readings:
            stats["skipped_no_reading"] += 1
            continue

        # Glosses and pos across all senses of the entry.
        glosses = [
            g for g in re.findall(r"<gloss[^>]*>([^<]*)</gloss>", entry) if g
        ]
        # pos values are XML entities like "&n;"; keep the entity name.
        pos = re.findall(r"<pos>&([a-z0-9-]+);</pos>", entry)

        # One (hanja, reading) pair per keb x reb cross-product.
        pairs = (
            [(k, r) for k in kanjis for r in readings]
            if kanjis
            else [(None, r) for r in readings]
        )

        for hanja, reading in pairs:
            stats["pairs_emitted"] += 1
            key = (hanja, reading)
            bucket = aggregated.get(key)
            if bucket is not None:
                stats["pairs_duplicate"] += 1
                # Keep the highest priority seen for this pair.
                bucket["priority"] = max(bucket["priority"], priority)
            else:
                bucket = {"english": [], "pos": [], "priority": priority}
                aggregated[key] = bucket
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
        "-- japanese_word_list seed generated from JMdict/EDRDG",
        "-- (http://www.edrdg.org/jmdict/edict.html), license CC BY-SA 4.0,",
        "-- copyright James William BREEN & EDRDG.",
        "-- Regenerate with:",
        "--   python3 data-raw/jmdict/generate_japanese_word_list_sql.py",
        "-- Split into many INSERT statements: a single giant INSERT can",
        "-- exhaust the WASM heap / SAH-pool journal and fail with SQLITE_IOERR.",
    ]
    body = []
    skipped = 0
    for (hanja, reading), bucket in rows:
        if not bucket["english"]:
            skipped += 1
            continue
        hanja_sql = "NULL" if hanja is None else f"'{clean_text(hanja)}'"
        english_sql = clean_text("; ".join(bucket["english"]))
        word_type = "; ".join(sorted(bucket["pos"])) or UNSPECIFIED
        if not bucket["pos"]:
            stats["word_type_unspecified"] += 1
        if hanja is None:
            stats["kana_only"] += 1
        body.append(
            f"({hanja_sql}, '{clean_text(reading)}', '{english_sql}', "
            f"'{word_type}', {bucket['priority']}, 'jmdict')"
        )
    stats["skipped_no_english"] = skipped
    stats["rows_written"] = len(body)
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
        r"'jmdict'\)[,]?$"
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
    print(f"  XML entries read:         {stats['entries_total']}")
    print(f"  (keb, reb) pairs emitted: {stats['pairs_emitted']}")
    print(f"  duplicate pairs merged:   {stats['pairs_duplicate']}")
    print(f"  skipped (no reading):     {stats['skipped_no_reading']}")
    print(f"  skipped (no English):     {stats['skipped_no_english']}")
    print(f"  SQL rows written:         {stats['rows_written']}")
    print(f"  unique (hanja,reading):   {len(seen_pairs)}")
    print(f"  kana-only (hanja NULL):   {stats['kana_only']}")
    print(f"  word_type unspecified:    {stats['word_type_unspecified']}")
    if errors:
        print(f"\nVALIDATION FAILED ({len(errors)} errors):", file=sys.stderr)
        for e in errors[:20]:
            print(f"  {e}", file=sys.stderr)
        sys.exit(1)
    print("\nvalidation: OK (all rows satisfy UNIQUE + NOT NULL)")


if __name__ == "__main__":
    main()