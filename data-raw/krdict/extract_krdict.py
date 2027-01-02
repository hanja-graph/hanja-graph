#!/usr/bin/env python3
"""Extract entries from the 한국어기초사전 (Basic Korean Dictionary) XML dump.

Input:  *_20261219.xml shards (krdict.korean.go.kr full download, 2026-12-19)
Output: krdict.jsonl — one JSON object per LexicalEntry:
        {id, word, hanja, pos, level, word_class, korean_definitions,
         english: [{lemma, definition}, ...]}

`word_class` maps the NIKL origin/native-Sino-loanword classification when
present (고유어/한자어/외래어/혼종어 appears as lexicalUnit or similar feats).

Usage:
    python3 extract_krdict.py > krdict.jsonl
"""
import glob
import json
import sys
import xml.etree.ElementTree as ET

SHARD_GLOB = "*_20261219.xml"


def feat(elem, att):
    """Return the val of the first direct-child <feat att=att>."""
    for f in elem:
        if f.tag == "feat" and f.get("att") == att:
            return f.get("val")
    return None


def extract_entry(le):
    lemma = le.find("Lemma")
    if lemma is None:
        return None
    word = feat(lemma, "writtenForm")
    if not word:
        return None

    english = []
    korean_defs = []
    for sense in le.findall("Sense"):
        kd = feat(sense, "definition")
        if kd:
            korean_defs.append(kd.strip())
        for eq in sense.findall("Equivalent"):
            if feat(eq, "language") == "영어":
                english.append(
                    {
                        "lemma": (feat(eq, "lemma") or "").strip(),
                        "definition": (feat(eq, "definition") or "").strip(),
                    }
                )

    return {
        "id": le.get("val") if le.get("att") == "id" else None,
        "word": word.strip(),
        "hanja": feat(le, "origin"),
        "pos": feat(le, "partOfSpeech"),
        "level": feat(le, "vocabularyLevel"),
        "word_unit": feat(le, "lexicalUnit"),
        "korean_definitions": korean_defs,
        "english": english,
    }


def main():
    total = with_hanja = with_en = 0
    for path in sorted(glob.glob(SHARD_GLOB)):
        for _, elem in ET.iterparse(path, events=("end",)):
            if elem.tag != "LexicalEntry":
                continue
            total += 1
            rec = extract_entry(elem)
            if rec:
                if rec["hanja"]:
                    with_hanja += 1
                if rec["english"]:
                    with_en += 1
                print(json.dumps(rec, ensure_ascii=False))
            elem.clear()
    print(
        f"# total: {total}, with hanja: {with_hanja}, with english: {with_en}",
        file=sys.stderr,
    )


if __name__ == "__main__":
    main()