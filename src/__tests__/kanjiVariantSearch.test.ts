import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { expect, test } from "vitest";
import {
  containsHangul,
  getKanjiVariantLikeClauses,
  mapKanjiVariants,
} from "../data/CardDataProvider.js";
import { KANJI_VARIANT_PAIRS } from "../data/kanjiVariantMap.js";

/**
 * Tests for cross-language kanji variant matching:
 *
 *   - mapKanjiVariants rewrites a query between Japanese shinjitai and
 *     traditional hanja in both directions, so a Korean-form query (韓國)
 *     reaches Japanese shinjitai rows (韓国) and vice versa.
 *   - containsHangul classifies hangul queries, which drive the
 *     hangul→hanja expansion that lets 한국 find both 韓國 and 韓国.
 *   - The shipped seeds contain the 한국 → 韓國 → 韓国 chain that
 *     motivated the fix (regression guard).
 */

test("mapKanjiVariants rewrites shinjitai to traditional and back", () => {
  expect(mapKanjiVariants("厳")).toBe("嚴");
  expect(mapKanjiVariants("嚴")).toBe("厳");
});

test("mapKanjiVariants maps the 韩国 forms in both directions", () => {
  expect(mapKanjiVariants("国")).toBe("國");
  expect(mapKanjiVariants("國")).toBe("国");
  // The exact chain the fix targets: Korean seed 韓國 ↔ JMdict 韓国.
  expect(mapKanjiVariants("韓國")).toBe("韓国");
  expect(mapKanjiVariants("韓国")).toBe("韓國");
});

test("mapKanjiVariants leaves unmapped characters untouched", () => {
  // 人 is identical in both scripts, so it is not a variant pair.
  expect(mapKanjiVariants("人")).toBe("人");
  expect(mapKanjiVariants("勉強")).toBe("勉強");
  expect(mapKanjiVariants("abc123")).toBe("abc123");
  expect(mapKanjiVariants("")).toBe("");
});

test("containsHangul classifies hangul queries", () => {
  expect(containsHangul("한국")).toBe(true);
  expect(containsHangul("한국어")).toBe(true);
  expect(containsHangul("한국 공부")).toBe(true);
  expect(containsHangul("かんこく")).toBe(false);
  // Simplified Chinese 韩国 is not hangul.
  expect(containsHangul("韩国")).toBe(false);
  expect(containsHangul("abc123")).toBe(false);
  expect(containsHangul("")).toBe(false);
});

test("variant pairs never collide between the two scripts", () => {
  expect(KANJI_VARIANT_PAIRS).toContainEqual(["厳", "嚴"]);
  expect(KANJI_VARIANT_PAIRS).toContainEqual(["国", "國"]);
  const shinjitai = new Set(KANJI_VARIANT_PAIRS.map(([s]) => s));
  const traditional = new Set(KANJI_VARIANT_PAIRS.map(([, t]) => t));
  // No character is both a shinjitai key and a traditional value, so the
  // bidirectional lookup never has to disambiguate a character's role.
  for (const ch of shinjitai) {
    expect(traditional.has(ch), `${ch} is both key and value`).toBe(false);
  }
});

test("multi-variant shinjitai keep one traditional form (documented tradeoff)", () => {
  // A few shinjitai have more than one traditional variant (叙 → 敍 and 敘).
  // The bidirectional map keeps a single variant per character; the reverse
  // direction stays exact because each traditional form is its own key.
  expect(KANJI_VARIANT_PAIRS).toContainEqual(["叙", "敍"]);
  expect(KANJI_VARIANT_PAIRS).toContainEqual(["叙", "敘"]);
  // Whichever variant wins, mapping back to shinjitai is exact.
  const mapped = mapKanjiVariants("叙");
  expect(["敍", "敘"]).toContain(mapped);
  expect(mapKanjiVariants(mapped)).toBe("叙");
});

test("shipped seeds contain the 한국 → 韓國 → 韓国 chain", () => {
  const krdict = readFileSync(
    fileURLToPath(
      new URL("../assets/sources/krdict/word_list.sql", import.meta.url)
    ),
    "utf-8"
  );
  const jmdict = readFileSync(
    fileURLToPath(
      new URL("../assets/sources/jmdict/japanese_word_list.sql", import.meta.url)
    ),
    "utf-8"
  );
  // The Korean seed resolves the hangul query 한국 to traditional 韓國 ...
  expect(krdict).toContain("('韓國', '한국', 'Korea'");
  // ... while the Japanese seed stores the shinjitai 韓国 for the same word,
  // so hangul expansion + variant mapping is what connects the two.
  expect(jmdict).toContain("('韓国', 'かんこく',");
  expect(mapKanjiVariants("韓國")).toBe("韓国");
});

test("getKanjiVariantLikeClauses matches both script variants of a character", () => {
  // The per-character sibling lookups (WordView, CardView) build their LIKE
  // conditions with this helper; 國 must reach both traditional and
  // shinjitai rows.
  const clauses = getKanjiVariantLikeClauses("國");
  expect(clauses).toContain("hanja LIKE '%國%'");
  expect(clauses).toContain("hanja LIKE '%国%'");
  // A character with no variant produces a single clause.
  expect(getKanjiVariantLikeClauses("人")).toBe("hanja LIKE '%人%'");
});

test("the Korean word page's Japanese siblings are reachable from the seeds", () => {
  // Regression guard for WordView(lang="kr"): looking up the Korean word
  // 한국 (hanja 韓國) must surface the Japanese twin 韓国 per character.
  // The lookup expands each character of 韓國 through mapKanjiVariants
  // (韓 → 韓, 國 → 国) and LIKE-matches japanese_word_list, so the jmdict
  // seed row for 韓国 must contain those expanded characters.
  const krdict = readFileSync(
    fileURLToPath(
      new URL("../assets/sources/krdict/word_list.sql", import.meta.url)
    ),
    "utf-8"
  );
  const jmdict = readFileSync(
    fileURLToPath(
      new URL("../assets/sources/jmdict/japanese_word_list.sql", import.meta.url)
    ),
    "utf-8"
  );
  expect(krdict).toContain("('韓國', '한국', 'Korea'");
  // Every character of the Korean word's hanja expands to a form that
  // appears in the Japanese seed's 韓国 row.
  const hanja = "韓國";
  const expanded = Array.from(hanja).map(mapKanjiVariants);
  expect(expanded).toEqual(["韓", "国"]);
  expect(jmdict).toContain(`('${expanded.join("")}', 'かんこく',`);
  // And the LIKE clauses built for each character match that row: the
  // clause references the expanded character, and the row's hanja contains it.
  const rowHanja = expanded.join("");
  for (const ch of expanded) {
    expect(getKanjiVariantLikeClauses(ch)).toContain(`hanja LIKE '%${ch}%'`);
    expect(rowHanja).toContain(ch);
  }
});

test("the cognate lookup chain 한국 ↔ 韓国 exists in both seeds", () => {
  // Regression guard for getCrossLanguageCognates: the definition-table
  // cognate rows. They match on the EXACT hanja string after variant
  // conversion, so the Korean seed's traditional 韓國 must map to a Japanese
  // row whose hanja is exactly the shinjitai 韓国, and vice versa.
  const krdict = readFileSync(
    fileURLToPath(
      new URL("../assets/sources/krdict/word_list.sql", import.meta.url)
    ),
    "utf-8"
  );
  const jmdict = readFileSync(
    fileURLToPath(
      new URL("../assets/sources/jmdict/japanese_word_list.sql", import.meta.url)
    ),
    "utf-8"
  );
  // Korean → Japanese: 韓國 converts to 韓国, which is the exact hanja of the
  // jmdict row for かんこく "Korea".
  expect(mapKanjiVariants("韓國")).toBe("韓国");
  expect(jmdict).toContain("('韓国', 'かんこく',");
  // Japanese → Korean: 韓国 converts back to 韓國, the exact hanja of the
  // krdict row for 한국 "Korea".
  expect(mapKanjiVariants("韓国")).toBe("韓國");
  expect(krdict).toContain("('韓國', '한국', 'Korea'");
  // The two dictionaries therefore share the cognate chain through the exact
  // hanja match, not through reading comparison.
});

test("the cognate chain 한국 ↔ 韓國/韩国 exists in the Chinese seed", () => {
  // The Chinese dictionary stores each entry twice (traditional and
  // simplified heads sharing the pinyin), so a Korean or Japanese cognate
  // lookup reaches the Chinese row through either script form.
  const cedict = readFileSync(
    fileURLToPath(
      new URL(
        "../assets/sources/cedict/chinese_word_list.sql",
        import.meta.url
      )
    ),
    "utf-8"
  );
  // The traditional head matches the Korean seed's exact hanja 韓國 ...
  expect(cedict).toContain("('韓國', 'Han2 guo2',");
  // ... and the simplified head is the simplified-script twin 韩国.
  expect(cedict).toContain("('韩国', 'Han2 guo2',");
  // Both forms share the same pinyin reading, so they unpack as one word.
  // The Korean→Chinese cognate lookup tries the head 韓國 first (exact
  // match on the traditional row); the Japanese→Chinese lookup tries
  // 韓国 first (miss) then 韓國 (hit), since 韓 has no shinjitai variant
  // in the map.
  expect(mapKanjiVariants("韓國")).toBe("韓国");
});