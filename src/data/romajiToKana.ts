// Convert Japanese romaji readings (as stored in hanja_readings.sql, e.g.
// "NICHI JITSU" space-separated tokens) to kana at render time: on-yomi
// become katakana, kun-yomi hiragana. The romaji stays the source of truth
// in the database; conversion is purely presentational.
//
// Covers all Hepburn rows present in the seeds, including palatalized
// morae (kya/kyu/kyo, sha/shu/sho, ...), the shi/chi/tsu/fu/ji specials,
// sokuon っ for doubled consonants, moraic ん (NN), and long vowels:
// ー in katakana, vowel repetition in hiragana.

const LONG_VOWEL_MARK = "ー"; // U+30FC, identical in both scripts

// Hiragana morae, longest first so the scanner can greedy-match.
const HIRAGANA_MORAE: ReadonlyArray<readonly [string, string]> = [
  // 3-character morae (palatalized)
  ["kya", "きゃ"],
  ["kyu", "きゅ"],
  ["kyo", "きょ"],
  ["gya", "ぎゃ"],
  ["gyu", "ぎゅ"],
  ["gyo", "ぎょ"],
  ["sha", "しゃ"],
  ["shu", "しゅ"],
  ["sho", "しょ"],
  ["sya", "しゃ"],
  ["syu", "しゅ"],
  ["syo", "しょ"],
  ["jya", "じゃ"],
  ["ja", "じゃ"],
  ["ji", "じ"],
  ["jyu", "じゅ"],
  ["ju", "じゅ"],
  ["jyo", "じょ"],
  ["jo", "じょ"],
  ["nya", "にゃ"],
  ["nyu", "にゅ"],
  ["nyo", "にょ"],
  ["hya", "ひゃ"],
  ["hyu", "ひゅ"],
  ["hyo", "ひょ"],
  ["bya", "びゃ"],
  ["byu", "びゅ"],
  ["byo", "びょ"],
  ["pya", "ぴゃ"],
  ["pyu", "ぴゅ"],
  ["pyo", "ぴょ"],
  ["mya", "みゃ"],
  ["myu", "みゅ"],
  ["myo", "みょ"],
  ["rya", "りゃ"],
  ["ryu", "りゅ"],
  ["ryo", "りょ"],
  // 2-character morae
  ["ka", "か"],
  ["ki", "き"],
  ["ku", "く"],
  ["ke", "け"],
  ["ko", "こ"],
  ["ga", "が"],
  ["gi", "ぎ"],
  ["gu", "ぐ"],
  ["ge", "げ"],
  ["go", "ご"],
  ["sa", "さ"],
  ["shi", "し"],
  ["si", "し"],
  ["su", "す"],
  ["se", "せ"],
  ["so", "そ"],
  ["za", "ざ"],
  ["zi", "じ"],
  ["zu", "ず"],
  ["ze", "ぜ"],
  ["zo", "ぞ"],
  ["ta", "た"],
  ["chi", "ち"],
  ["ti", "ち"],
  ["cha", "ちゃ"],
  ["chu", "ちゅ"],
  ["cho", "ちょ"],
  ["tsu", "つ"],
  ["tu", "つ"],
  ["te", "て"],
  ["to", "と"],
  ["da", "だ"],
  ["di", "ぢ"],
  ["du", "づ"],
  ["de", "で"],
  ["do", "ど"],
  ["na", "な"],
  ["ni", "に"],
  ["nu", "ぬ"],
  ["ne", "ね"],
  ["no", "の"],
  ["ha", "は"],
  ["hi", "ひ"],
  ["fu", "ふ"],
  ["hu", "ふ"],
  ["fi", "ふ"],
  ["fe", "へ"],
  ["he", "へ"],
  ["ho", "ほ"],
  ["ba", "ば"],
  ["bi", "び"],
  ["bu", "ぶ"],
  ["be", "べ"],
  ["bo", "ぼ"],
  ["pa", "ぱ"],
  ["pi", "ぴ"],
  ["pu", "ぷ"],
  ["pe", "ぺ"],
  ["po", "ぽ"],
  ["ma", "ま"],
  ["mi", "み"],
  ["mu", "む"],
  ["me", "め"],
  ["mo", "も"],
  ["ya", "や"],
  ["yu", "ゆ"],
  ["yo", "よ"],
  ["ra", "ら"],
  ["ri", "り"],
  ["ru", "る"],
  ["re", "れ"],
  ["ro", "ろ"],
  ["wa", "わ"],
  ["wi", "ゐ"],
  ["we", "うゑ"],
  ["wo", "を"],
  // 1-character morae
  ["a", "あ"],
  ["i", "い"],
  ["u", "う"],
  ["e", "え"],
  ["o", "お"],
  ["n", "ん"],
];

const MORAE_MAP: Map<string, string> = (() => {
  const map = new Map<string, string>();
  const sorted = [...HIRAGANA_MORAE].sort((a, b) => b[0].length - a[0].length);
  for (const [romaji, kana] of sorted) {
    map.set(romaji.toLowerCase(), kana);
  }
  return map;
})();

const VOWELS = new Set(["a", "i", "u", "e", "o"]);

// Small-y glide kana that can take a following long vowel (kyu/shu/... + u).
const GLIDE_ENDINGS = new Set(["ゃ", "ゅ", "ょ"]);

const KATAKANA_OFFSET = 0x60; // あ → ア

function toKatakana(hiragana: string): string {
  let out = "";
  for (const ch of hiragana) {
    const code = ch.codePointAt(0)!;
    // Shift hiragana (U+3041–U+3096) only; leave ー (U+30FC) as-is.
    out +=
      code >= 0x3041 && code <= 0x3096
        ? String.fromCodePoint(code + KATAKANA_OFFSET)
        : ch;
  }
  return out;
}

// Common romaji typos in the seed data, fixed before scanning. Longer
// forms come first so CHYUU is normalized before the CHYU rule can fire.
const TYPO_FIXES: ReadonlyArray<readonly [string, string]> = [
  ["SHYUU", "SHUU"],
  ["CHYUU", "CHUU"],
  ["SHYOU", "SHOU"],
  ["CHYU", "CHU"],
];

function applyTypoFixes(token: string): string {
  let out = token;
  for (const [from, to] of TYPO_FIXES) {
    out = out.split(from).join(to);
  }
  return out;
}

/**
 * Convert a single romaji token (e.g. "NICHI", "SENNIN", "MOPPARA") to
 * kana. Unknown characters are skipped. `katakana` selects the output
 * script; long vowels use ー in katakana and vowel repetition in hiragana.
 */
export function romajiToKana(token: string, katakana: boolean): string {
  const work = applyTypoFixes(token);
  let out = "";
  let i = 0;
  // Vowel of the last emitted mora (null for ん/っ or nothing yet), used
  // to detect long vowels.
  let lastVowel: string | null = null;
  // Whether the last emitted mora ended in a small glide (き/し/に/... + ゃゅょ).
  let lastWasGlide = false;

  while (i < work.length) {
    const ch = work[i];
    if (ch === " ") {
      out += " ";
      i++;
      lastVowel = null;
      lastWasGlide = false;
      continue;
    }
    const rest = work.slice(i).toLowerCase();

    // NN → ん; advance 1 so the second N rescans as the next mora
    // (SENNIN → せんにん, KANNA → かんな, ONNA → おんな).
    if (rest.startsWith("nn") && i + 1 < work.length) {
      out += "ん";
      i++;
      lastVowel = null;
      lastWasGlide = false;
      continue;
    }

    // Doubled consonants (other than n) → sokuon っ; advance 1
    // (KITTE → きって, TATTOBU → たっとぶ, MOPPARA → もっぱら).
    if (
      i + 1 < work.length &&
      work[i + 1].toLowerCase() === ch.toLowerCase() &&
      !VOWELS.has(ch.toLowerCase()) &&
      ch.toLowerCase() !== "n"
    ) {
      out += "っ";
      i++;
      lastVowel = null;
      lastWasGlide = false;
      continue;
    }

    // Greedy longest-match mora (up to 3 chars).
    let matched: string | null = null;
    let matchedLen = 0;
    for (let len = Math.min(3, work.length - i); len >= 1; len--) {
      const kana = MORAE_MAP.get(rest.slice(0, len));
      if (kana) {
        matched = kana;
        matchedLen = len;
        break;
      }
    }
    if (matched === null) {
      // Unknown character: skip it.
      i++;
      lastVowel = null;
      lastWasGlide = false;
      continue;
    }

    const romajiSlice = rest.slice(0, matchedLen);
    const isGlide = [...GLIDE_ENDINGS].some((g) => matched.endsWith(g));

    // Long vowel: a glide mora (きょ/しゅ/...) or a vowel mora followed
    // by the same vowel → ー in katakana, vowel repetition in hiragana.
    if (matchedLen === 1 && VOWELS.has(romajiSlice)) {
      const v = romajiSlice;
      if ((lastWasGlide && v === "u") || lastVowel === v) {
        out += katakana ? LONG_VOWEL_MARK : matched;
        i++;
        lastVowel = v;
        lastWasGlide = false;
        continue;
      }
    }

    out += katakana ? toKatakana(matched) : matched;
    i += matchedLen;
    // Track the trailing vowel of the emitted mora for long-vowel detection
    // (fu → lastVowel "u", ka → "a", n → null).
    const trailingVowel = romajiSlice.slice(-1);
    lastVowel = VOWELS.has(trailingVowel) ? trailingVowel : null;
    lastWasGlide = isGlide;
  }

  return out;
}

/**
 * Convert a space-separated romaji reading list (e.g. "NICHI JITSU") to
 * kana, preserving the spaces between tokens.
 */
export function romajiListToKana(romaji: string, katakana: boolean): string {
  return romaji
    .split(/\s+/)
    .filter((t) => t.length > 0)
    .map((token) => romajiToKana(token, katakana))
    .join(" ");
}