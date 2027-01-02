#!/usr/bin/env python3
"""Extract Korean entries with hanja from the ko.wiktionary wiktextract dump.

Input:  raw-wiktextract-data.jsonl.gz (kaikki.org, dump dated 2026-11-01)
Output: kowiktionary-hanja.jsonl — one JSON object per line:
        {word, hanja, pos, glosses, romanizations}

Usage:
    python3 extract_wiktionary.py > kowiktionary-hanja.jsonl
"""
import gzip
import json
import re
import sys

INPUT = "raw-wiktextract-data.jsonl.gz"
HANJA_RE = re.compile(r"한자\s*([一-鿟㐀-䶿]+)")


def main():
    count = 0
    with gzip.open(INPUT, "rt", encoding="utf-8") as f:
        for line in f:
            d = json.loads(line)
            if d.get("lang_code") != "ko":
                continue
            etym = " ".join(d.get("etymology_texts") or [])
            m = HANJA_RE.search(etym)
            if not m:
                continue
            roman = [
                s.get("roman")
                for s in d.get("sounds") or []
                if s.get("tags") and "romanization" in s["tags"] and s.get("roman")
            ]
            glosses = [
                g
                for sense in d.get("senses") or []
                for g in sense.get("glosses") or []
            ]
            rec = {
                "word": d.get("word"),
                "hanja": m.group(1),
                "pos": d.get("pos"),
                "glosses": glosses,
                "romanizations": sorted(set(roman)),
            }
            print(json.dumps(rec, ensure_ascii=False))
            count += 1
    print(f"# entries with hanja: {count}", file=sys.stderr)


if __name__ == "__main__":
    main()