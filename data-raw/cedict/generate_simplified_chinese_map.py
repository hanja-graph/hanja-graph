#!/usr/bin/env python3
"""Generate src/data/simplifiedChineseMap.ts and
src/data/simplifiedChineseOverrides.ts from CC-CEDICT headword pairs.

Input:  cedict_ts.u8  (CC-CEDICT, https://www.mdbg.net/chinese/dictionary,
        CC BY-SA 4.0)
Output: ../../src/data/simplifiedChineseMap.ts
        ../../src/data/simplifiedChineseOverrides.ts

CC-CEDICT gives every entry as "<traditional> <simplified> ...".  Pairing the
characters of the two headwords positionally (only when both heads have the
same length, so the alignment is unambiguous) yields a traditional ↔
simplified character map, e.g. 國 → 国, 漢 → 汉.

A few traditional characters have more than one simplified candidate in
CC-CEDICT (e.g. 餘 → 余/馀); the most frequent candidate wins, with
alphabetical order breaking ties, so the emitted map is deterministic.

The emitted module exports the pairs plus a pure `toSimplifiedChinese`
helper that rewrites a headword character by character from traditional
to simplified.  The direction is one-way on purpose: the seed already
stores both scripts, so a simplified headword simply has no characters
to rewrite (its chars are not traditional keys).

Some traditional characters (e.g. 乾, 么, 宁) appear in CC-CEDICT in
both roles — traditional key AND simplified counterpart — and are
script-ambiguous, so their pairs are dropped: the affected words show
no simplified form rather than a wrong one.

The character map is a heuristic: it rewrites each character
independently, which is wrong for a minority of headwords.  The second
output is a headword-keyed override table that corrects those cases.
For every stored headword it decides the correct simplified form using
the headword's genuine CC-CEDICT twins:

  * no genuine twin            -> the headword IS its own simplified
                                   form (stored identically); if the
                                   char map would change it, SUPPRESS
                                   (show no row).
  * one genuine twin, and the
    headword is never stored
    identically to itself      -> the twin is the correct simplified
                                   form; if the char map disagrees,
                                   REWRITE to the twin.
  * the headword is stored both
    identically AND with a twin,
    or it has several distinct
    twins                      -> reading-dependent / AMBIGUOUS: emit no
                                   override, so the char map (which
                                   leaves dropped script-ambiguous chars
                                   unchanged) decides, and the row is
                                   hidden when the result equals the
                                   headword.

The override table is keyed by headword only; the app looks up the
current word's headword before falling back to `toSimplifiedChinese`.

Source data: https://www.mdbg.net/chinese/dictionary (CC BY-SA 4.0)
Re-run: cd data-raw/cedict && python3 generate_simplified_chinese_map.py
"""
import os
import re
import sys
from collections import Counter, defaultdict

INPUT = "cedict_ts.u8"
OUTPUT = "../../src/data/simplifiedChineseMap.ts"
OUTPUT_OVERRIDES = "../../src/data/simplifiedChineseOverrides.ts"

# <traditional> <simplified> [<pinyin>] <english gloss>
ENTRY_RE = re.compile(r"^(\S+)\s+(\S+)\s+\[([^]]+)\]\s+/(.+)/$")


def parse_entries(path):
    """Return the list of (traditional, simplified, pinyin) triples."""
    entries = []
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#"):
                continue
            match = ENTRY_RE.match(line)
            if not match:
                continue
            entries.append((match.group(1), match.group(2), match.group(3)))
    return entries


def collect_candidates(entries):
    """Return trad char -> Counter of simp chars, from aligned headword pairs.

    Only entries whose traditional and simplified heads have the same
    character count contribute: positional alignment is unambiguous there,
    while length-mismatched heads would require a real diff algorithm.
    """
    candidates = {}  # trad char -> Counter[simp char]
    aligned = 0
    for traditional, simplified, _ in entries:
        if traditional == simplified:
            continue
        if len(traditional) != len(simplified):
            continue
        aligned += 1
        for t, s in zip(traditional, simplified):
            if t != s:
                bucket = candidates.setdefault(t, Counter())
                bucket[s] += 1
    return candidates, aligned


def resolve(candidates):
    """Pick one simplified form per traditional character.

    Most frequent candidate wins; ties break alphabetically so the output
    is deterministic.

    Characters that appear in BOTH roles — as a traditional headword
    character with a simplified counterpart, and as the simplified
    counterpart of some other traditional character (e.g. 乾: 乳臭未乾 →
    乳臭未干 but 乹 → 乾) are script-ambiguous: the character alone
    cannot tell us which script a headword is written in.  Those pairs
    are dropped, so such words simply show no simplified form rather
    than a wrong one (e.g. 乾隆, stored identically in both scripts,
    must not render as 干隆).
    """
    simp_values = {simp for counter in candidates.values() for simp in counter}
    resolved = {}
    dropped = []
    for trad, counter in candidates.items():
        if trad in simp_values:
            dropped.append(trad)
            continue
        best = sorted(counter.items(), key=lambda kv: (-kv[1], kv[0]))[0][0]
        resolved[trad] = best
    return resolved, dropped


def compute_overrides(entries, resolved):
    """Decide the correct simplified headword for every stored headword.

    Returns (rewrite, suppress, ambiguous):
      rewrite  : dict headword -> stored simplified twin
      suppress : set headword (correct form is the headword itself)
      ambiguous: set headword (reading-dependent; no override emitted)

    The seed stores each CC-CEDICT entry twice (traditional head and
    simplified head, same pinyin), so a headword's genuine twins are the
    simplified heads of the entries it appears in.
    """
    stored = set()  # (head, pinyin) rows the seed writes
    for traditional, simplified, pinyin in entries:
        stored.add((traditional, pinyin))
        if simplified != traditional:
            stored.add((simplified, pinyin))
    stored_heads = {head for head, _ in stored}

    real_twins = defaultdict(set)  # traditional head -> {simplified != head}
    all_twins = defaultdict(set)   # traditional head -> {simplified}, incl. == head
    for traditional, simplified, _ in entries:
        all_twins[traditional].add(simplified)
        if simplified != traditional:
            real_twins[traditional].add(simplified)

    def to_simplified(text):
        return "".join(resolved.get(char, char) for char in text)

    rewrite = {}
    suppress = set()
    ambiguous = set()
    for head in sorted(stored_heads):
        charmap = to_simplified(head)
        twins = real_twins.get(head, set())
        has_self = head in all_twins.get(head, set())
        if not twins:
            # Stored identically in both scripts: the headword IS its own
            # simplified form.  Suppress only if the char map would change it.
            if charmap != head:
                suppress.add(head)
        elif has_self:
            # Some readings simplify, some do not: reading-dependent.
            ambiguous.add(head)
        elif len(twins) == 1:
            twin = next(iter(twins))
            if charmap != twin:
                rewrite[head] = twin
            # else char map already agrees; no override needed.
        else:
            # Several distinct twins and never stored identically: ambiguous.
            ambiguous.add(head)
    return rewrite, suppress, ambiguous


def emit_ts(pairs):
    pairs = sorted(pairs)
    lines = [
        "// AUTO-GENERATED by data-raw/cedict/generate_simplified_chinese_map.py — do not edit.",
        "//",
        "// Traditional ↔ simplified Chinese character pairs, derived from",
        "// CC-CEDICT headword pairs:",
        "//   https://www.mdbg.net/chinese/dictionary (CC BY-SA 4.0)",
        "//",
        "// Each pair is [traditional, simplified]. Characters with more than",
        "// one simplified candidate in CC-CEDICT (e.g. 餘 → 余/馀) resolve to",
        "// their most frequent candidate. The helper rewrites a headword from",
        "// traditional to simplified; simplified headwords pass through.",
        "// Re-generate: cd data-raw/cedict && python3 generate_simplified_chinese_map.py",
        "",
        "export type SimplifiedChinesePair = readonly [string, string];",
        "",
        "export const SIMPLIFIED_CHINESE_PAIRS: ReadonlyArray<SimplifiedChinesePair> = [",
    ]
    for trad, simp in pairs:
        lines.append(f'  ["{trad}", "{simp}"],')
    lines += [
        "];",
        "",
        "const TRAD_TO_SIMP: ReadonlyMap<string, string> = new Map(",
        "  SIMPLIFIED_CHINESE_PAIRS.map(([trad, simp]) => [trad, simp])",
        ");",
        "",
        "/**",
        " * Rewrite `text` from traditional to simplified, character by",
        " * character. Characters with no known counterpart are left",
        " * unchanged, so a simplified headword passes through untouched.",
        " */",
        "export function toSimplifiedChinese(text: string): string {",
        "  let out = \"\";",
        "  for (const char of text) {",
        "    out += TRAD_TO_SIMP.get(char) ?? char;",
        "  }",
        "  return out;",
        "}",
        "",
    ]
    return "\n".join(lines)


def emit_overrides_ts(rewrite, suppress):
    heads = sorted(set(rewrite) | suppress)
    lines = [
        "// AUTO-GENERATED by data-raw/cedict/generate_simplified_chinese_map.py — do not edit.",
        "//",
        "// Headword-keyed corrections for `toSimplifiedChinese`, derived from",
        "// CC-CEDICT headword pairs:",
        "//   https://www.mdbg.net/chinese/dictionary (CC BY-SA 4.0)",
        "//",
        "// The character map rewrites each character independently, which is",
        "// wrong for a minority of headwords. This table records the exact",
        "// stored simplified twin for those headwords (a string value) or",
        "// marks them as having no distinct simplified form (a null value,",
        "// so the 簡體字 row is hidden). Headwords that are reading-dependent",
        "// or have several distinct twins are deliberately absent: the",
        "// character map decides for them.",
        "// Re-generate: cd data-raw/cedict && python3 generate_simplified_chinese_map.py",
        "",
        "import { toSimplifiedChinese } from \"./simplifiedChineseMap\";",
        "",
        "/** Headword -> stored simplified twin, or null to show no row. */",
        "export const SIMPLIFIED_CHINESE_OVERRIDES: ReadonlyMap<string, string | null> = new Map([",
    ]
    for head in heads:
        if head in rewrite:
            lines.append(f'  ["{head}", "{rewrite[head]}"],')
        else:
            lines.append(f'  ["{head}", null],')
    lines += [
        "]);",
        "",
        "/**",
        " * Return the simplified form to display for `headword`: the exact",
        " * stored twin when the headword is in the override table (null when",
        " * it has no distinct simplified form), otherwise the character-map",
        " * result. Simplified headwords and unmapped characters pass through",
        " * unchanged.",
        " */",
        "export function simplifiedChineseFor(headword: string): string | null {",
        "  const override = SIMPLIFIED_CHINESE_OVERRIDES.get(headword);",
        "  if (override !== undefined) {",
        "    return override;",
        "  }",
        "  return toSimplifiedChinese(headword);",
        "}",
        "",
    ]
    return "\n".join(lines)


def main():
    script_dir = os.path.dirname(os.path.abspath(__file__))
    input_path = os.path.join(script_dir, INPUT)
    output_path = os.path.normpath(os.path.join(script_dir, OUTPUT))
    overrides_path = os.path.normpath(os.path.join(script_dir, OUTPUT_OVERRIDES))
    if not os.path.exists(input_path):
        print(f"ERROR: {input_path} not found", file=sys.stderr)
        sys.exit(1)

    entries = parse_entries(input_path)
    candidates, aligned = collect_candidates(entries)
    resolved, dropped = resolve(candidates)
    rewrite, suppress, ambiguous = compute_overrides(entries, resolved)

    multi = {t: c for t, c in candidates.items() if len(c) > 1}
    pairs = sorted(resolved.items())

    os.makedirs(os.path.dirname(output_path), exist_ok=True)
    with open(output_path, "w", encoding="utf-8") as f:
        f.write(emit_ts(pairs))
    with open(overrides_path, "w", encoding="utf-8") as f:
        f.write(emit_overrides_ts(rewrite, suppress))

    print(f"wrote {output_path}")
    print(f"wrote {overrides_path}")
    print(f"  CEDICT entries read:   {len(entries)}")
    print(f"  aligned head pairs:    {aligned}")
    print(f"  mapped characters:     {len(pairs)}")
    print(f"  multi-candidate chars: {len(multi)}")
    for trad, counter in sorted(multi.items()):
        ranked = sorted(counter.items(), key=lambda kv: (-kv[1], kv[0]))
        detail = ", ".join(f"{s}×{n}" for s, n in ranked)
        choice = resolved[trad] if trad in resolved else "dropped (script-ambiguous)"
        print(f"    {trad} → {detail}  (chose {choice})")
    if dropped:
        print(f"  dropped (both roles):  {len(dropped)}: {' '.join(dropped)}")
    print(f"  override rewrite heads:  {len(rewrite)}")
    print(f"  override suppress heads: {len(suppress)}")
    print(f"  ambiguous (no override): {len(ambiguous)}")


if __name__ == "__main__":
    main()