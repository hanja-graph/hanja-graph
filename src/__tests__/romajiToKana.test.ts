import { expect, test } from "vitest";
import {
  romajiListToKana,
  romajiToKana,
} from "../data/romajiToKana.js";

/**
 * Tests for the romaji → kana converter used to render Japanese readings
 * on word pages (on-yomi in katakana, kun-yomi in hiragana). Calibration
 * cases are taken from the Unihan-derived seeds (hanja_readings.sql):
 *
 *   - 日 = NICHI / JITSU, 月 = GETSU / GATSU, 水 = SUI, 公 = KOU,
 *     国 = KOKU, 三 = SAN, 本 = HON.
 *   - Long vowels: SHUU → シュー / しゅう, KYUU → キュー.
 *   - Moraic ん: SENNIN → せんにん, ONNA → おんな.
 *   - Sokuon っ: KITTE → きって, TATTOBU → たっとぶ, MOPPARA → もっぱら.
 */

test("simple on-yomi convert to katakana", () => {
  expect(romajiToKana("NICHI", true)).toBe("ニチ");
  expect(romajiToKana("JITSU", true)).toBe("ジツ");
  expect(romajiToKana("GETSU", true)).toBe("ゲツ");
  expect(romajiToKana("GATSU", true)).toBe("ガツ");
  expect(romajiToKana("SUI", true)).toBe("スイ");
  expect(romajiToKana("KOU", true)).toBe("コウ");
  expect(romajiToKana("KOKU", true)).toBe("コク");
  expect(romajiToKana("GAKU", true)).toBe("ガク");
  expect(romajiToKana("SAN", true)).toBe("サン");
  expect(romajiToKana("HON", true)).toBe("ホン");
});

test("simple kun-yomi convert to hiragana", () => {
  expect(romajiToKana("NICHI", false)).toBe("にち");
  expect(romajiToKana("SAN", false)).toBe("さん");
  expect(romajiToKana("HON", false)).toBe("ほん");
  expect(romajiToKana("ONNA", false)).toBe("おんな");
});

test("long vowels use ー in katakana and repeat in hiragana", () => {
  expect(romajiToKana("SHUU", true)).toBe("シュー");
  expect(romajiToKana("SHUU", false)).toBe("しゅう");
  expect(romajiToKana("KYUU", true)).toBe("キュー");
  expect(romajiToKana("YUU", true)).toBe("ユー");
  expect(romajiToKana("CHUU", true)).toBe("チュー");
  expect(romajiToKana("RYUU", true)).toBe("リュー");
  expect(romajiToKana("JUU", true)).toBe("ジュー");
  expect(romajiToKana("FUU", true)).toBe("フー");
  expect(romajiToKana("KII", true)).toBe("キー");
  expect(romajiToKana("ROO", true)).toBe("ロー");
});

test("seed-data typos are normalized before conversion", () => {
  expect(romajiToKana("SHYUU", true)).toBe("シュー");
  expect(romajiToKana("CHYUU", true)).toBe("チュー");
  expect(romajiToKana("SHYOU", true)).toBe("ショー");
  expect(romajiToKana("CHYU", true)).toBe("チュ");
});

test("ji, z-row and cha/chu/cho morae are covered", () => {
  expect(romajiToKana("JITSU", true)).toBe("ジツ");
  expect(romajiToKana("JI", false)).toBe("じ");
  expect(romajiToKana("ZI", true)).toBe("ジ");
  expect(romajiToKana("ZA", false)).toBe("ざ");
  expect(romajiToKana("ZU", true)).toBe("ズ");
  expect(romajiToKana("ZE", false)).toBe("ぜ");
  expect(romajiToKana("ZO", true)).toBe("ゾ");
  expect(romajiToKana("ZO", false)).toBe("ぞ");
  expect(romajiToKana("CHA", true)).toBe("チャ");
  expect(romajiToKana("CHU", false)).toBe("ちゅ");
  expect(romajiToKana("CHO", true)).toBe("チョ");
});

test("moraic n from NN sequences", () => {
  expect(romajiToKana("SENNIN", false)).toBe("せんにん");
  expect(romajiToKana("KANNA", false)).toBe("かんな");
  expect(romajiToKana("ONNA", false)).toBe("おんな");
  expect(romajiToKana("KANNUKI", false)).toBe("かんぬき");
  expect(romajiToKana("SHINNYOU", false)).toBe("しんにょう");
});

test("doubled consonants become sokuon", () => {
  expect(romajiToKana("KITTE", false)).toBe("きって");
  expect(romajiToKana("TATTOBU", false)).toBe("たっとぶ");
  expect(romajiToKana("MOPPARA", false)).toBe("もっぱら");
  expect(romajiToKana("NOTTORU", false)).toBe("のっとる");
  expect(romajiToKana("SUPPON", false)).toBe("すっぽん");
  expect(romajiToKana("RAKKYOU", false)).toBe("らっきょう");
});

test("space-separated reading lists keep their spaces", () => {
  expect(romajiListToKana("NICHI JITSU", true)).toBe("ニチ ジツ");
  expect(romajiListToKana("NICHI JITSU", false)).toBe("にち じつ");
});

test("unknown characters are skipped", () => {
  expect(romajiToKana("MEU", false)).toBe("めう");
  expect(romajiToKana("BAU", false)).toBe("ばう");
});