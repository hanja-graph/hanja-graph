import { expect, test } from "vitest";
import {
  Word,
  unpackJapaneseWordsFromQuery,
  wordRelevanceSort,
} from "../data/CardDataProvider.js";

/**
 * Tests for Japanese search support on the search page:
 *
 *   - Japanese words are represented as Word with `reading` set (the kana
 *     reading, also repeated in `hangul`); Korean words leave `reading`
 *     undefined.
 *   - unpackJapaneseWordsFromQuery aggregates english glosses per
 *     (hanja, reading) pair, mirroring the Korean unpack behaviour.
 */

test("Korean words are not flagged as Japanese", () => {
  const word = new Word("人", "인", "person");
  expect(word.isJapanese).toBe(false);
  expect(word.reading).toBeUndefined();
  expect(word.hanjaHangul).toBe("人인");
});

test("Japanese words carry the kana reading and are flagged as Japanese", () => {
  const word = new Word("勉強", "べんきょう", "to study", "べんきょう", undefined, undefined, undefined, "jp");
  expect(word.isJapanese).toBe(true);
  expect(word.isKorean).toBe(false);
  expect(word.isChinese).toBe(false);
  expect(word.hanja).toBe("勉強");
  expect(word.hangul).toBe("べんきょう");
  expect(word.reading).toBe("べんきょう");
  expect(word.lang).toBe("jp");
});

test("kana-only Japanese words keep hanja NULL", () => {
  const word = new Word(null, "アパート", "apartment", "アパート", undefined, undefined, undefined, "jp");
  expect(word.isJapanese).toBe(true);
  expect(word.hanja).toBeNull();
  expect(word.reading).toBe("アパート");
});

test("Chinese words carry pinyin and are flagged as Chinese", () => {
  const word = new Word("學習", "xue2 xi2", "to study", "xue2 xi2", undefined, "cedict", undefined, "cn");
  expect(word.isChinese).toBe(true);
  expect(word.isJapanese).toBe(false);
  expect(word.isKorean).toBe(false);
  expect(word.hanja).toBe("學習");
  expect(word.reading).toBe("xue2 xi2");
  expect(word.lang).toBe("cn");
});

test("unpackJapaneseWordsFromQuery aggregates english per hanja+reading", () => {
  const words = unpackJapaneseWordsFromQuery({
    columns: ["hanja", "reading", "english"],
    values: [
      ["勉強", "べんきょう", "to study"],
      ["勉強", "べんきょう", "diligence"],
      ["日本人", "にほんじん", "Japanese person"],
      [null, "さくら", "cherry blossom"],
    ],
    error: undefined,
    query: undefined,
  });
  expect(words.length).toBe(3);
  for (const word of words) {
    expect(word.isJapanese).toBe(true);
  }
  const benkyou = words.find((w) => w.reading === "べんきょう")!;
  expect(benkyou.hanja).toBe("勉強");
  expect(benkyou.english).toBe("to study, diligence");
  const sakura = words.find((w) => w.hanja === null)!;
  expect(sakura.reading).toBe("さくら");
  expect(sakura.english).toBe("cherry blossom");
});

test("unpackJapaneseWordsFromQuery keeps different readings of the same kanji separate", () => {
  const words = unpackJapaneseWordsFromQuery({
    columns: ["hanja", "reading", "english"],
    values: [
      ["生", "なま", "raw, fresh"],
      ["生", "いける", "to live"],
    ],
    error: undefined,
    query: undefined,
  });
  expect(words.length).toBe(2);
  expect(words.map((w) => w.reading).sort()).toEqual(["いける", "なま"]);
  for (const word of words) {
    expect(word.hanja).toBe("生");
  }
});

test("unpackJapaneseWordsFromQuery handles empty results", () => {
  const words = unpackJapaneseWordsFromQuery({
    columns: [],
    values: [],
    error: undefined,
    query: undefined,
  });
  expect(words).toEqual([]);
});
test("unpackJapaneseWordsFromQuery carries priority and keeps the max per pair", () => {
  const words = unpackJapaneseWordsFromQuery({
    columns: ["hanja", "reading", "english", "priority"],
    values: [
      ["厳正", "げんせい", "strict", 50],
      ["厳正", "げんせい", "rigid", 50],
      ["日本人", "にほんじん", "Japanese person", 100],
      [null, "さくら", "cherry blossom", 20],
    ],
    error: undefined,
    query: undefined,
  });
  const gensho = words.find((w) => w.hanja === "厳正")!;
  expect(gensho.priority).toBe(50);
  expect(gensho.english).toBe("strict, rigid");
  const nihonjin = words.find((w) => w.reading === "にほんじん")!;
  expect(nihonjin.priority).toBe(100);
  const sakura = words.find((w) => w.hanja === null)!;
  expect(sakura.priority).toBe(20);
});

test("unpackJapaneseWordsFromQuery leaves Korean-style rows without priority", () => {
  // The Korean unpack path selects only three columns; priority stays
  // undefined rather than defaulting to 0.
  const words = unpackJapaneseWordsFromQuery({
    columns: ["hanja", "reading", "english"],
    values: [["生", "なま", "raw"]],
    error: undefined,
    query: undefined,
  });
  expect(words[0].priority).toBeUndefined();
});

test("wordRelevanceSort ranks common Japanese words first", () => {
  const common = new Word("日本", "にほん", "Japan", "にほん", 100, undefined, undefined, "jp");
  const obscure = new Word("珍重", "ちんちょう", "to treasure", "ちんちょう", 0, undefined, undefined, "jp");
  expect([obscure, common].sort(wordRelevanceSort)).toEqual([common, obscure]);
  expect([common, obscure].sort(wordRelevanceSort)).toEqual([common, obscure]);
});

test("wordRelevanceSort keeps Korean ordering (priority ignored)", () => {
  const a = new Word("人", "인", "person");
  const b = new Word(null, "사람", "person");
  // Korean words have no priority; the existing hangul-length rules apply.
  const sorted = [a, b].sort(wordRelevanceSort);
  expect(sorted.length).toBe(2);
  expect(sorted[0].hangul.length).toBeLessThanOrEqual(sorted[1].hangul.length);
});
