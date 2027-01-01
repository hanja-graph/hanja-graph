/**
 * Parsing and reference data for the Unihan `kHangul` field (UAX #38).
 *
 * `kHangul` records the modern Korean pronunciation(s) of an ideograph in
 * Hangul, with its source(s) following a colon. A single field can carry
 * several space-delimited readings, each with its own codes — e.g. `전:1
 * 진:N`. The codes say which Korean character list the reading comes from:
 *
 *   0  KS X 1001 — the old Korean standard Hanja list
 *   1  KS X 1002 — the extended Korean Hanja list
 *   E  한문 교육용 기초 한자 — the government's education-use basic Hanja
 *   N  인명용 한자 — the Hanja list permitted for personal names
 *   X  the character was formerly at this code point in the Korean source,
 *      but was later removed
 */

/** One reading from a `kHangul` field: Hangul syllables plus source codes. */
export interface KHangulReading {
  readonly hangul: string;
  /**
   * The source codes following the colon, e.g. `"0E"` or `"N"`. Empty when
   * the field carried no colon — every seed value has one, but the parse is
   * defensive so malformed values degrade instead of disappearing.
   */
  readonly codes: string;
}

/**
 * What each UAX #38 source code means, shown in the tooltip on the word
 * page's 標準 field. Keyed by the single code character; the observed code
 * combinations in the seed data are 0, 0E, 0EN, 0N, 1, 1E, 1N, E, N, X.
 */
export const KHANGUL_SOURCE_CODE_DESCRIPTIONS: Readonly<
  Record<string, string>
> = {
  "0": "KS X 1001 — the old Korean standard Hanja list.",
  "1": "KS X 1002 — the extended Korean Hanja list.",
  E: "한문 교육용 기초 한자 — the government's education-use basic Hanja (the school-curriculum list).",
  N: "인명용 한자 — the Hanja list permitted for personal names.",
  X: "the character was formerly at this code point in the Korean source, but was later removed.",
};

/**
 * Splits a raw `kHangul` value into its readings. Each space-delimited
 * token is `hangul:codes`; the colon is matched defensively, so a token
 * without one still yields its Hangul with empty codes.
 */
export function parseKHangul(value: string): Array<KHangulReading> {
  const readings: Array<KHangulReading> = [];
  for (const token of value.trim().split(/\s+/)) {
    if (token.length === 0) {
      continue;
    }
    const colon = token.indexOf(":");
    if (colon === -1) {
      readings.push({ hangul: token, codes: "" });
    } else {
      readings.push({
        hangul: token.slice(0, colon),
        codes: token.slice(colon + 1),
      });
    }
  }
  return readings;
}

/**
 * The hangul readings of a `kHangul` value with their source codes stripped
 * — e.g. `"전:1 진:N"` becomes `"전 진"`. For compact displays (the character
 * popup's header) that show the reading without its provenance.
 */
export function kHangulDisplay(value: string): string {
  return parseKHangul(value)
    .map((reading) => reading.hangul)
    .join(" ");
}