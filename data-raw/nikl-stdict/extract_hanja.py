#!/usr/bin/env python3
"""Extract Sino-Korean (한자어) entries with hanja from NIKL stdict XML shards.

Usage:
    python3 extract_hanja.py > sinokorean.jsonl   # all entries
    python3 extract_hanja.py --check 엄정          # spot-check a word
"""
import glob
import json
import re
import sys
import xml.etree.ElementTree as ET

SHARD_GLOB = "*.xml"


def iter_items():
    for path in sorted(glob.glob(SHARD_GLOB)):
        for _, elem in ET.iterparse(path, events=("end",)):
            if elem.tag == "item":
                yield elem
                elem.clear()


def extract(item):
    info = item.find("word_info")
    if info is None:
        return None
    raw_word = info.findtext("word")
    word_type = info.findtext("word_type")
    if raw_word is None:
        return None
    # NIKL appends numeric homograph disambiguators (엄정01, 엄정-하다02)
    word = re.sub(r"\d+$", "", raw_word.strip())
    hanja = None
    orig = info.find("original_language_info")
    if orig is not None:
        lang = orig.findtext("language_type") or ""
        ol = orig.findtext("original_language")
        if ol and "한자" in lang:
            hanja = ol
    pos_list = []
    definitions = []
    for pos_info in info.findall("pos_info"):
        pos_tag = pos_info.findtext("pos")
        if pos_tag:
            pos_list.append(pos_tag)
        for pos in pos_info.findall("comm_pattern_info/sense_info"):
            definition = pos.findtext("definition")
            if definition:
                definitions.append(definition.strip())
    return {
        "word": word,
        "headword": raw_word.strip(),
        "word_type": word_type,
        "word_unit": info.findtext("word_unit"),
        "hanja": hanja,
        "pos": sorted(set(p for p in pos_list if p)),
        "definitions": definitions,
    }


def main():
    if "--check" in sys.argv:
        target = sys.argv[sys.argv.index("--check") + 1]
        found = 0
        for item in iter_items():
            rec = extract(item)
            if rec and (rec["word"] == target or rec["hanja"] == target):
                print(json.dumps(rec, ensure_ascii=False, indent=2))
                found += 1
        if not found:
            print(f"no entry for {target!r}")
        return

    total = sino = with_hanja = 0
    for item in iter_items():
        total += 1
        rec = extract(item)
        if rec and rec["word_type"] == "한자어":
            sino += 1
            if rec["hanja"]:
                with_hanja += 1
            print(json.dumps(rec, ensure_ascii=False))
    print(
        f"# total items: {total}, Sino-Korean: {sino}, with hanja: {with_hanja}",
        file=sys.stderr,
    )


if __name__ == "__main__":
    main()