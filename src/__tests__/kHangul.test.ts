import { expect, test } from "vitest";
import {
  parseKHangul,
  kHangulDisplay,
  KHANGUL_SOURCE_CODE_DESCRIPTIONS,
} from "../data/kHangul.js";

/**
 * Tests for the Unihan kHangul parser and source-code reference used by
 * the 標準 row on word pages. Calibration cases come from the Unihan-derived
 * seeds (hanja_readings.sql):
 *
 *   - U+8A00 言 = 언:0E (single reading, two codes).
 *   - Multi-reading fields like 전:1 진:N and 탈:0E 태:N.
 *   - The full observed code set: 0, 0E, 0EN, 0N, 1, 1E, 1N, E, N, X.
 */

test("a single reading with codes parses into hangul and codes", () => {
  expect(parseKHangul("언:0E")).toEqual([{ hangul: "언", codes: "0E" }]);
});

test("multiple readings split on whitespace, keeping per-reading codes", () => {
  expect(parseKHangul("전:1 진:N")).toEqual([
    { hangul: "전", codes: "1" },
    { hangul: "진", codes: "N" },
  ]);
  expect(parseKHangul("탈:0E 태:N")).toEqual([
    { hangul: "탈", codes: "0E" },
    { hangul: "태", codes: "N" },
  ]);
});

test("a reading without a colon yields its hangul with empty codes", () => {
  expect(parseKHangul("언")).toEqual([{ hangul: "언", codes: "" }]);
});

test("surrounding and repeated whitespace is tolerated", () => {
  expect(parseKHangul("  언:0E  ")).toEqual([{ hangul: "언", codes: "0E" }]);
  expect(parseKHangul("전:1   진:N")).toEqual([
    { hangul: "전", codes: "1" },
    { hangul: "진", codes: "N" },
  ]);
});

test("every observed source code character has a description", () => {
  // The distinct code combinations present in the seed data.
  const observed = ["0", "0E", "0EN", "0N", "1", "1E", "1N", "E", "N", "X"];
  for (const code of observed) {
    for (const codeChar of code) {
      expect(KHANGUL_SOURCE_CODE_DESCRIPTIONS[codeChar]).toBeTruthy();
    }
  }
});

test("kHangulDisplay strips the source codes, keeping the readings", () => {
  expect(kHangulDisplay("언:0E")).toBe("언");
  expect(kHangulDisplay("전:1 진:N")).toBe("전 진");
  expect(kHangulDisplay("탈:0E 태:N")).toBe("탈 태");
  // A field without codes (or without a colon) survives unchanged.
  expect(kHangulDisplay("언")).toBe("언");
});