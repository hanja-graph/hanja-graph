#!/usr/bin/env python3
"""Check: does toSimplifiedChinese(trad_head) always equal the stored
simplified head? The seed stores (trad, simp) pairs from CC-CEDICT; the map
resolves multi-candidate chars to the most frequent candidate. If a specific
entry uses a LESS frequent candidate, the char-by-char conversion would differ
from the stored simplified head -> broken link on the 簡體字 row.

This script reports any such mismatch.
"""
import re
import sys
from collections import Counter

CEDICT = "cedict_ts.u8"
MAP_TS = "../../src/data/simplifiedChineseMap.ts"

# Parse the generated map (source of truth for the app).
pairs = []
with open(MAP_TS, encoding="utf-8") as f:
    for line in f:
        m = re.match(r'\s*\["(.+?)",\s*"(.+?)"\],', line)
        if m:
            pairs.append((m.group(1), m.group(2)))
trad_to_simp = dict(pairs)
print(f"map pairs: {len(pairs)}")

# Parse CC-CEDICT headword pairs.
head_re = re.compile(r"^(.+?)\s+(.+?)\s+\[")
trad_simp_pairs = []  # (traditional_head, simplified_head)
with open(CEDICT, encoding="utf-8") as f:
    for line in f:
        if line.startswith("#"):
            continue
        m = head_re.match(line)
        if not m:
            continue
        trad_simp_pairs.append((m.group(1), m.group(2)))
print(f"cedict head pairs: {len(trad_simp_pairs)}")

def to_simplified(text):
    return "".join(trad_to_simp.get(c, c) for c in text)

mismatches = []
for trad, simp in trad_simp_pairs:
    if to_simplified(trad) != simp:
        mismatches.append((trad, simp, to_simplified(trad)))

print(f"mismatches: {len(mismatches)}")
for trad, simp, converted in mismatches[:30]:
    print(f"  {trad} -> stored {simp}, converted {converted}")
if len(mismatches) > 30:
    print(f"  ... and {len(mismatches) - 30} more")
sys.exit(1 if mismatches else 0)