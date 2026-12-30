import { queryDictionary, QueryResponse } from "../db/CardDatabase.js";
import { CardReviewState } from "../scheduler/SM2";
import wordListScheme from "../assets//schemas/word_list.sql?raw";
import japaneseWordListSchema from "../assets//schemas/japanese_word_list.sql?raw";
import hanjaReadingsSchema from "../assets//schemas/hanja_readings.sql?raw";


import radicalsSchema from "../assets//schemas/radicals.sql?raw";
import tagsSchema from "../assets//schemas/tags.sql?raw";
import reviewsSchema from "../assets//schemas/reviews.sql?raw";

import wordListData from "../assets//sources/bravender/word_list.sql?raw";
import hanjaReadingsData from "../assets//sources/unihan/hanja_readings.sql?raw";


import radicalsData from "../assets//sources/bravender/radicals.sql?raw";
import tagsData from "../assets//sources/john/tags.sql?raw";
import reviewsData from "../assets//sources/john/reviews.sql?raw";








import { getWordListSource, loadWordListSeed } from "./wordListSource.js";
import {
  getJapaneseWordListSource,
  loadJapaneseWordListSeed,
} from "./japaneseWordListSource.js";
import { KANJI_VARIANT_PAIRS } from "./kanjiVariantMap.js";

export const loadTable = async (
  schema: any,
  dataSources: Array<any>,
  probeQuery: string
) => {
  let selectFromHanjasResult = await queryDictionary(probeQuery);
  if (selectFromHanjasResult.error) {
    let seedResult = await queryDictionary(schema);
    console.log(seedResult);
    if (seedResult.error) {
      throw new Error(`Schema seeding failed: ${seedResult.error}`);
    }
    for (const dataSource of dataSources) {
      seedResult = await queryDictionary(dataSource);
      console.log(seedResult);
      if (seedResult.error) {
        throw new Error(`Data seeding failed: ${seedResult.error}`);
      }
    }
  } else {
    console.log("no need to seed");
  }
  selectFromHanjasResult = await queryDictionary(probeQuery);
  if (selectFromHanjasResult.error) {
    console.log(selectFromHanjasResult);
    throw new Error(
      `Seeding failed; after seeding, we got error ${selectFromHanjasResult.error}`
    );
  }
};

export const wordRelevanceSort = (a: Word, b: Word) => {
  // Japanese words: higher priority (more common) first. Korean words leave
  // priority undefined, so this branch only applies when both are Japanese.
  if (a.isJapanese && b.isJapanese) {
    const priorityDiff = (b.priority ?? 0) - (a.priority ?? 0);
    if (priorityDiff !== 0) {
      return priorityDiff;
    }
  }
  if (a.hanja === null && b.hanja !== null) {
    return 1;
  }
  if (a.hangul.length === b.hangul.length && b.hanja !== undefined) {
    return -1;
  } else if (a.hangul.length === b.hangul.length && a.hanja !== undefined) {
    return 1;
  }
  return a.hangul.length - b.hangul.length;
};

export const initializeAndSeedDictionary = async () => {
  console.log("Seeding radicals");
  await loadTable(
    radicalsSchema,
    [radicalsData],
    "SELECT * FROM radicals LIMIT 1;"
  );
  console.log("Seeding English Hanja definitions.");
  await loadTable(
    hanjaReadingsSchema,
    [hanjaReadingsData],
    "SELECT * FROM hanja_readings LIMIT 1;"
  );
  console.log("Seeding hanja words.");
  const wordListSource = getWordListSource();
  console.log(`Seeding word_list from ${wordListSource}.`);
  const selectedWordList = await loadWordListSeed(wordListSource);
  await loadTable(
    wordListScheme,
    [wordListData, selectedWordList],
    "SELECT * FROM word_list LIMIT 1;"
  );

  console.log("Seeding Japanese words.");
  // Migration: databases created before `priority` existed hold a 4-column
  // `japanese_word_list`. The table is fully regenerable from the committed
  // seed, so drop it and let loadTable re-seed with the current schema.
  const japaneseTableInfo = await queryDictionary(
    "PRAGMA table_info(japanese_word_list);"
  );
  const japaneseTableRows: Array<Array<any>> = japaneseTableInfo.values ?? [];
  const japaneseTableExists = japaneseTableRows.length > 0;
  const hasPriorityColumn = japaneseTableRows.some((row) => row[1] === "priority");
  if (japaneseTableExists && !hasPriorityColumn) {
    console.log(
      "Migrating japanese_word_list: dropping pre-priority table to re-seed."
    );
    await queryDictionary("DROP TABLE IF EXISTS japanese_word_list;");
  }
  const japaneseWordListSource = getJapaneseWordListSource();
  console.log(`Seeding japanese_word_list from ${japaneseWordListSource}.`);
  const selectedJapaneseWordList =
    await loadJapaneseWordListSeed(japaneseWordListSource);
  await loadTable(
    japaneseWordListSchema,
    [selectedJapaneseWordList],
    "SELECT * FROM japanese_word_list LIMIT 1;"
  );

  console.log("Seeding tags.");
  await loadTable(tagsSchema, [tagsData], "SELECT * FROM tags LIMIT 1;");

  console.log("Seeding reviews.");
  await loadTable(
    reviewsSchema,
    [reviewsData],
    "SELECT * FROM reviews LIMIT 1;"
  );
  console.log("Done seeding all.");
};

/**
 * Drops and re-seeds only the `japanese_word_list` table from the currently
 * selected source (see japaneseWordListSource.ts). Used by the DB browser
 * after the user switches Japanese word-list source; `loadTable` skips
 * seeding when the table already exists, so the DROP must happen first.
 */
export const reseedJapaneseWordList = async () => {
  await queryDictionary("DROP TABLE IF EXISTS japanese_word_list;");
  const source = getJapaneseWordListSource();
  console.log(`Reseeding japanese_word_list from ${source}.`);
  const seed = await loadJapaneseWordListSeed(source);
  await loadTable(
    japaneseWordListSchema,
    [seed],
    "SELECT * FROM japanese_word_list LIMIT 1;"
  );
};

function assertCharacter(maybeCharacter: string) {
  if (maybeCharacter.length != 1) {
    throw new Error("Is not a character");
  }
}

export class Word {
  constructor(
    readonly hanja: string | null,
    readonly hangul: string,
    readonly english: string,
    readonly reading?: string,
    readonly priority?: number
  ) {}

  /**
   * Japanese words carry their kana reading in `reading` (and repeat it in
   * `hangul` so the shared sorting/aggregation code keeps working); Korean
   * words leave `reading` undefined.
   *
   * `priority` is a commonness score (higher = more common) used to rank
   * Japanese search results; Korean words leave it undefined.
   */
  public get isJapanese(): boolean {
    return this.reading !== undefined;
  }

  public get hanjaHangul() {
    if (this.hanja !== null) {
      return `${this.hanja}${this.hangul}`;
    } else {
      return `${this.hangul}`;
    }
  }
}

const unpackWordValues = (
  values: Array<any>,
  makeWord: (
    hanja: string | null,
    script: string,
    english: string,
    priority?: number
  ) => Word
): Array<Word> => {
  const words: Array<Word> = [];
  const wordsMap: Map<string, Map<string, Set<string>>> = new Map();
  // Tracks the highest priority per (hanja, script) pair so Japanese search
  // results can be ranked by commonness. Korean rows have no priority column
  // and simply leave it undefined.
  const priorityMap: Map<string, Map<string, number>> = new Map();
  for (const res of values) {
    const hanja = res[0];
    const hangul = res[1];
    const english = res[2];
    const priority = res.length > 3 ? res[3] : undefined;
    let hangulMap: Map<string, Set<string>> = new Map();
    if (wordsMap.has(hanja)) {
      hangulMap = wordsMap.get(hanja)!;
    }
    let englishSet: Set<string> = new Set();
    if (hangulMap.has(hangul)) {
      englishSet = hangulMap.get(hangul)!;
    }
    englishSet.add(english);
    hangulMap.set(hangul, englishSet);
    wordsMap.set(hanja, hangulMap);
    if (priority !== undefined && priority !== null) {
      let hangulPriorityMap: Map<string, number> = new Map();
      if (priorityMap.has(hanja)) {
        hangulPriorityMap = priorityMap.get(hanja)!;
      }
      hangulPriorityMap.set(
        hangul,
        Math.max(hangulPriorityMap.get(hangul) ?? 0, priority)
      );
      priorityMap.set(hanja, hangulPriorityMap);
    }
  }
  for (const [hanja, hangulMap] of wordsMap) {
    for (const [hangul, englishList] of hangulMap) {
      let englishString = "";
      let i = 0;
      for (const englishDef of englishList) {
        englishString += englishDef;
        i++;
        if (i < englishList.size) {
          englishString += ", ";
        }
      }
      const priority = priorityMap.get(hanja)?.get(hangul);
      words.push(
        priority === undefined
          ? makeWord(hanja, hangul, englishString)
          : makeWord(hanja, hangul, englishString, priority)
      );
    }
  }
  return words;
};

const unpackWordsFromQuery = (queryResult: QueryResponse) =>
  unpackWordValues(queryResult.values, (hanja, hangul, english) =>
    new Word(hanja, hangul, english)
  );

export const unpackJapaneseWordsFromQuery = (queryResult: QueryResponse) =>
  unpackWordValues(queryResult.values, (hanja, reading, english, priority) =>
    new Word(hanja, reading, english, reading, priority)
  );

export class Deck {
  constructor(readonly name: string) {}
}

export interface CardReviewStateEntry {
  readonly word: Word;
  cardReviewState: CardReviewState;
  lastReviewed: string;
}

export interface DeckReviewManifest {
  reviewState: Array<CardReviewStateEntry>;
}

export interface ReviewDump {
  hanja: Array<string>;
  hangul: Array<string>;
  interval: Array<number>;
  easinessFactor: Array<number>;
  lastReviewed: Array<string>;
}

export interface TagsDump {
  hanja: Array<string>;
  hangul: Array<string>;
  name: Array<string>;
}

export interface ExtraWordsDump {
  hanja: Array<string>;
  hangul: Array<string>;
  english: Array<string>;
}

export interface UserDataDump {
  reviews: ReviewDump;
  tags: TagsDump;
  extra_words: ExtraWordsDump;
}

export const validateReviewDump = (obj: any): ReviewDump => {
  let i = 0;
  const fields = [
    "hanja",
    "hangul",
    "easinessFactor",
    "lastReviewed",
    "interval",
  ];
  for (const field of fields) {
    if (obj[field] === undefined) {
      throw new Error(`Field ${field} does not exist on blob.`);
    }
    i++;
    if (i == 0) {
      const prevailingLength: number = obj[field].length;
      for (const thisField of fields) {
        const thisLength: number = obj[thisField].length;
        if (thisLength != prevailingLength) {
          throw new Error(
            `Field ${field} is of length ${thisLength}, not ${prevailingLength}.`
          );
        }
      }
    }
  }
  const res = obj as ReviewDump;
  return res;
};

export const validateTagsDump = (obj: any): ReviewDump => {
  let i = 0;
  const fields = ["hanja", "hangul", "name"];
  for (const field of fields) {
    if (obj[field] === undefined) {
      throw new Error(`Field ${field} does not exist on blob.`);
    }
    i++;
    if (i == 0) {
      const prevailingLength: number = obj[field].length;
      for (const thisField of fields) {
        const thisLength: number = obj[thisField].length;
        if (thisLength != prevailingLength) {
          throw new Error(
            `Field ${field} is of length ${thisLength}, not ${prevailingLength}.`
          );
        }
      }
    }
  }
  const res = obj as ReviewDump;
  return res;
};

export const validateUserDataDump = (obj: any): UserDataDump => {
  validateReviewDump(obj["reviews"]);
  validateTagsDump(obj["tags"]);
  const res = obj as UserDataDump;
  return res;
};

export async function getWord(hanjahangul: string): Promise<Word | undefined> {
  const query = `SELECT hanja, hangul, english
    FROM word_list
    WHERE hanja || hangul = '${hanjahangul}' OR hanja IS NULL AND hangul = '${hanjahangul}';`;
  const queryResult = await queryDictionary(query);
  const results = unpackWordsFromQuery(queryResult);
  return results[0];
}

/**
 * Single-word lookup for Japanese vocabulary, mirroring `getWord` for Korean.
 * Japanese words live in `japanese_word_list` keyed on (hanja, reading); the
 * lookup key is the word's `hanjaHangul` (hanja + kana reading, or the kana
 * reading alone when the word is written without kanji, e.g. あさって).
 */
export async function getJapaneseWord(
  hanjaHangul: string
): Promise<Word | undefined> {
  const query = `SELECT hanja, reading, english, priority
    FROM japanese_word_list
    WHERE hanja || reading = '${hanjaHangul}' OR hanja IS NULL AND reading = '${hanjaHangul}';`;
  const queryResult = await queryDictionary(query);
  const results = unpackJapaneseWordsFromQuery(queryResult);
  return results[0];
}

/**
 * Full per-character reading row from `hanja_readings`, used by the word
 * dictionary view to show every column (Korean hangul, Japanese on/kun,
 * Chinese Mandarin, English definition) without hiding anything.
 */
export interface HanjaReadingInfo {
  readonly koreanHangul: string | null;
  readonly japaneseOn: string | null;
  readonly japaneseKun: string | null;
  readonly chineseMandarin: string | null;
  readonly definition: string | null;
}

export async function getHanjaReadingInfo(
  hanja: string
): Promise<HanjaReadingInfo | undefined> {
  assertCharacter(hanja);
  const codepoint =
    "U+" + hanja.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0");
  const query = `SELECT korean_hangul, japanese_on, japanese_kun, chinese_mandarin, definition FROM hanja_readings WHERE codepoint = '${codepoint}'`;
  const result = await queryDictionary(query);
  if (result.values.length === 0) {
    return undefined;
  }
  const [koreanHangul, japaneseOn, japaneseKun, chineseMandarin, definition] =
    result.values[0];
  return {
    koreanHangul: koreanHangul ?? null,
    japaneseOn: japaneseOn ?? null,
    japaneseKun: japaneseKun ?? null,
    chineseMandarin: chineseMandarin ?? null,
    definition: definition ?? null,
  };
}

export async function getEnglishDefinitionForHanja(
  hanja: string
): Promise<string | undefined> {
  assertCharacter(hanja);
  const codepoint = 'U+' + hanja.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0');
  const query = `SELECT korean_hangul, definition FROM hanja_readings WHERE codepoint = '${codepoint}'`;
  const result = await queryDictionary(query);
  if (result.values.length === 0) {
    return undefined;
  }
  const [koreanHangul, definition] = result.values[0];
  let def = '';
  if (koreanHangul) {
    def += koreanHangul;
    if (definition) {
      def += '/';
    }
  }
  if (definition) {
    def += definition;
  }
  return def;
}

export async function getSiblings(
  hanja: string | null,
  hangulWord: string
): Promise<Array<Word>> {
  if (hanja == null) {
    return [];
  }
  assertCharacter(hanja);
  const hanjaQuery = `
  SELECT DISTINCT hanja, hangul
    FROM word_list
  WHERE hanja LIKE '%${hanja}%' AND hangul != '${hangulWord}' ORDER BY length(hangul) LIMIT 10;`;
  const hanjaQueryResult = await queryDictionary(hanjaQuery);
  const siblings: Array<Word> = [];
  const siblingResults = hanjaQueryResult.values;
  for (const rec of siblingResults) {
    const word = await getWord(`${rec[0]}${rec[1]}`);
    if (word) {
      siblings.push(word);
    }
  }
  return siblings;
}

/**
 * Japanese counterpart of `getSiblings`: words in `japanese_word_list` that
 * contain the given kanji character, ordered by commonness (priority) and
 * length. Returns an empty list for native-only words (hanja === null).
 */
export async function getJapaneseSiblings(
  hanja: string | null,
  reading: string
): Promise<Array<Word>> {
  if (hanja == null) {
    return [];
  }
  assertCharacter(hanja);
  const query = `
  SELECT hanja, reading, english, priority
    FROM japanese_word_list
  WHERE hanja LIKE '%${hanja}%' AND reading != '${reading}'
  ORDER BY priority DESC, length(reading) LIMIT 30;`;
  const queryResult = await queryDictionary(query);
  return unpackJapaneseWordsFromQuery(queryResult);
}

/**
 * Japanese words sharing a kanji character, with cross-script variant
 * expansion. Korean hanja are stored in traditional form (e.g. 韓國) while
 * Japanese vocabulary uses shinjitai (e.g. 韓国), so a plain `LIKE` on one
 * form silently misses the other. This expands the search through
 * `mapKanjiVariants` so a traditional character also reaches shinjitai rows
 * (and vice versa). It is the cross-language sibling lookup used by the card
 * view; unlike `getJapaneseSiblings` it takes no reading to exclude, because
 * the Korean card word never appears in `japanese_word_list`.
 */
export async function getJapaneseSiblingsForCharacter(
  hanja: string
): Promise<Array<Word>> {
  assertCharacter(hanja);
  const variants = new Set<string>([hanja]);
  variants.add(mapKanjiVariants(hanja));
  const likeClauses = Array.from(variants)
    .map((variant) => `hanja LIKE '%${variant}%'`)
    .join(" OR ");
  const query = `
  SELECT hanja, reading, english, priority
    FROM japanese_word_list
   WHERE ${likeClauses}
   ORDER BY priority DESC, length(reading) LIMIT 30;`;
  const queryResult = await queryDictionary(query);
  return unpackJapaneseWordsFromQuery(queryResult);
}

export async function searchForCardWithHanja(
  searchQuery: string
): Promise<Array<Word>> {
  const query = `
  SELECT hanja, hangul, english
    FROM word_list
  WHERE hanja LIKE '%${searchQuery}%'`;
  const results = await queryDictionary(query);
  return unpackWordsFromQuery(results);
}

export async function searchForCardWithHangul(
  searchQuery: string
): Promise<Array<Word>> {
  const query = `
  SELECT hanja, hangul, english
  FROM word_list 
  WHERE hangul LIKE '%${searchQuery}%'`;
  const results = await queryDictionary(query);
  return unpackWordsFromQuery(results);
}

export async function searchForCardWithEnglish(
  searchQuery: string
): Promise<Array<Word>> {
  const query = `
  SELECT hanja, hangul, english
  FROM word_list 
  WHERE english LIKE '%${searchQuery}%'`;
  const results = await queryDictionary(query);
  return unpackWordsFromQuery(results);
}

export async function searchJapaneseWordWithHanja(
  searchQuery: string
): Promise<Array<Word>> {
  const query = `
  SELECT hanja, reading, english, priority
  FROM japanese_word_list
  WHERE hanja LIKE '%${searchQuery}%'`;
  const results = await queryDictionary(query);
  return unpackJapaneseWordsFromQuery(results);
}

export async function searchJapaneseWordWithReading(
  searchQuery: string
): Promise<Array<Word>> {
  const query = `
  SELECT hanja, reading, english, priority
  FROM japanese_word_list
  WHERE reading LIKE '%${searchQuery}%'`;
  const results = await queryDictionary(query);
  return unpackJapaneseWordsFromQuery(results);
}

export async function searchJapaneseWordWithEnglish(
  searchQuery: string
): Promise<Array<Word>> {
  const query = `
  SELECT hanja, reading, english, priority
  FROM japanese_word_list
  WHERE english LIKE '%${searchQuery}%'`;
  const results = await queryDictionary(query);
  return unpackJapaneseWordsFromQuery(results);
}

/**
 * Bidirectional lookup built from the generated OpenCC pairs in
 * kanjiVariantMap.ts: Japanese shinjitai (e.g. 国) ↔ traditional hanja
 * (e.g. 國). Registering both directions lets a query written in either
 * script match rows stored in the other — the Korean seed uses traditional
 * forms (韓國) while Japanese vocabulary uses shinjitai (韓国).
 *
 * No character is both a shinjitai key and a traditional value, so the two
 * directions never collide. A few shinjitai characters have more than one
 * traditional variant (e.g. 叙 maps to both 敍 and 敘); for those the map
 * keeps a single variant, which is a deliberate, minor recall tradeoff —
 * the reverse direction (traditional → shinjitai) stays exact because each
 * traditional form is its own key.
 */
const kanjiVariantMap = new Map<string, string>();
for (const [shinjitai, traditional] of KANJI_VARIANT_PAIRS) {
  kanjiVariantMap.set(shinjitai, traditional);
  kanjiVariantMap.set(traditional, shinjitai);
}

/**
 * Rewrites every character of `query` to its script variant (shinjitai ↔
 * traditional), leaving unmapped characters untouched. Pure, so it is
 * exported for tests.
 */
export function mapKanjiVariants(query: string): string {
  return Array.from(query)
    .map((ch) => kanjiVariantMap.get(ch) ?? ch)
    .join("");
}

// Hangul Jamo, Compatibility Jamo, and Syllables. The single broad range
// (U+3131-U+D79D) used previously also spanned the CJK Unified Ideographs
// block, so any kanji query was misread as Hangul; these explicit ranges
// match only genuine Hangul. SearchView uses the same ranges to classify a
// query when pre-filling the add-word form.
const HANGUL_RE = /[\u1100-\u11FF\u3130-\u318F\uAC00-\uD7A3]/u;

export const containsHangul = (query: string): boolean =>
  HANGUL_RE.test(query);

/**
 * Resolves a whole Hangul word to its candidate Hanja via exact-hangul
 * `word_list` rows. A Hangul syllable is ambiguous on its own (한 maps to
 * dozens of codepoints), so whole-word resolution is the reliable path; the
 * result lets the Japanese kanji search match e.g. 한국 → 韓國 → 韓国.
 */
export async function expandHangulToHanja(
  query: string
): Promise<Array<string>> {
  const escaped = query.replace(/'/g, "''");
  const sql = `SELECT DISTINCT hanja FROM word_list WHERE hangul = '${escaped}' AND hanja IS NOT NULL LIMIT 25`;
  const result = await queryDictionary(sql);
  if (result.error) {
    return [];
  }
  return result.values.map((row) => row[0]);
}

export async function fuzzySearch(searchQuery: string): Promise<Array<Word>> {
  const word = await getWord(searchQuery);
  if (word != undefined) {
    return [word];
  }
  let words: Array<Word> = [];
  // Always search with the raw query so Hangul and English lookups keep working.
  words = words.concat(await searchForCardWithHanja(searchQuery));
  words = words.concat(await searchForCardWithHangul(searchQuery));
  words = words.concat(await searchForCardWithEnglish(searchQuery));
  // Japanese words match on kanji (hanja column) and kana (reading column);
  // hangul queries simply never match Japanese rows, which have no hangul.
  words = words.concat(await searchJapaneseWordWithHanja(searchQuery));
  words = words.concat(await searchJapaneseWordWithReading(searchQuery));
  words = words.concat(await searchJapaneseWordWithEnglish(searchQuery));
  const mappedQuery = mapKanjiVariants(searchQuery);
  if (mappedQuery !== searchQuery) {
    // Additionally search using the variant-mapped query so that e.g. a
    // traditional-form query (韓國) also reaches shinjitai rows (韓国).
    words = words.concat(await searchForCardWithHanja(mappedQuery));
    words = words.concat(await searchForCardWithHangul(mappedQuery));
    words = words.concat(await searchForCardWithEnglish(mappedQuery));
    words = words.concat(await searchJapaneseWordWithHanja(mappedQuery));
    words = words.concat(await searchJapaneseWordWithReading(mappedQuery));
    words = words.concat(await searchJapaneseWordWithEnglish(mappedQuery));
  }
  if (containsHangul(searchQuery)) {
    // Hangul queries never match Japanese rows directly (they store kana,
    // not hangul), so resolve the whole word to its Hanja via word_list and
    // search Japanese rows with the Hanja and its script variant:
    // 한국 → 韓國 → 韓国.
    const hanjaCandidates = await expandHangulToHanja(searchQuery);
    const alreadySearched = new Set<string>();
    for (const hanja of hanjaCandidates) {
      for (const variant of [hanja, mapKanjiVariants(hanja)]) {
        if (variant !== searchQuery && !alreadySearched.has(variant)) {
          alreadySearched.add(variant);
          words = words.concat(await searchJapaneseWordWithHanja(variant));
        }
      }
    }
  }
  words.sort(wordRelevanceSort);
  return words;
}

export async function getDecks(): Promise<Array<Deck>> {
  const query = "SELECT DISTINCT name FROM tags;";
  const res = await queryDictionary(query);
  let decks: Array<Deck> = [];
  for (const elem of res.values) {
    decks = decks.concat(new Deck(elem[0]));
  }
  return decks;
}

export async function getCardsForDeck(
  deckName: string
): Promise<DeckReviewManifest> {
  const query = `SELECT tags.hanja as hanja, 
    tags.hangul AS hangul, 
    reviews.easiness_factor as easiness_factor,
    reviews.interval as interval,
    reviews.last_reviewed as last_reviewed
  FROM tags 
  LEFT JOIN reviews
    ON tags.hanja = reviews.hanja 
      AND tags.hangul = reviews.hangul 
  WHERE tags.name = '${deckName}';`;
  const res = await queryDictionary(query);
  let states: Array<CardReviewStateEntry> = [];
  for (const elem of res.values) {
    let hanjaHangul = `${elem[0]}${elem[1]}`;
    if (elem[0] === "NULL") {
      hanjaHangul = elem[1];
    }
    const word = await getWord(hanjaHangul);
    if (word === undefined || word === null) {
      continue;
    }
    states.push({
      word: word,
      cardReviewState: new CardReviewState(0, elem[2], elem[3]),
      lastReviewed: elem[4],
    });
  }
  return {
    reviewState: states,
  };
}

export async function getReviewBatch(
  deckName: string
): Promise<DeckReviewManifest> {
  const query = `
  SELECT tags.hanja as hanja, 
    tags.hangul as hangul, 
    reviews.easiness_factor as easiness_factor,
    reviews.interval as interval,
    reviews.last_reviewed as last_reviewed
  FROM tags
  LEFT OUTER JOIN reviews ON
    tags.hanja = reviews.hanja AND
    tags.hangul = reviews.hangul
  WHERE tags.name = '${deckName}'
    AND ((unixepoch(datetime('now')) - unixepoch(reviews.last_reviewed)) / (60.0*60.0*24.0) > reviews.interval
      OR reviews.interval IS NULL
      OR reviews.easiness_factor IS NULL);
  `;
  const res = await queryDictionary(query);
  let states: Array<CardReviewStateEntry> = [];
  for (const elem of res.values) {
    let hanjaHangul = `${elem[0]}${elem[1]}`;
    if (elem[0] === "NULL") {
      hanjaHangul = elem[1];
    }
    const word = await getWord(hanjaHangul);
    if (word === undefined) {
      throw new Error("Cound not fetch word.");
    }
    states.push({
      word: word,
      cardReviewState: new CardReviewState(0, elem[2], elem[3]),
      lastReviewed: elem[4],
    });
  }
  return {
    reviewState: states,
  };
}

const buildHanjaString = (hanja: string | null) => {
  return hanja === null ? "'NULL'" : `'${hanja}'`;
};

export async function postReview(
  hanja: string | null,
  hangul: string,
  interval: number,
  easinessFactor: number
): Promise<void> {
  const query = `INSERT INTO reviews(hanja, hangul, interval, easiness_factor, last_reviewed) VALUES
(${buildHanjaString(
    hanja
  )}, '${hangul}', ${interval}, ${easinessFactor}, datetime('now'))
  ON CONFLICT(hanja, hangul) DO UPDATE SET
      last_reviewed = datetime('now'),
      interval = ${interval},
      easiness_factor = ${easinessFactor}
  WHERE reviews.hanja = ${buildHanjaString(hanja)}
    AND reviews.hangul = '${hangul}';`;
  const res = await queryDictionary(query);
  if (res.error != undefined) {
    throw new Error(res.error);
  }
}

export async function addWord(
  hanja: string | null,
  hangul: string,
  english: string
): Promise<void> {
  let hanjaString = "NULL";
  if (hanja) {
    hanjaString = `'${hanja}'`;
  }
  let query = `INSERT INTO word_list
    (hanja, hangul, english, word_type)
    VALUES
    (${hanjaString}, '${hangul}', '${english}', 'custom') ON CONFLICT DO NOTHING;`;
  const res = await queryDictionary(query);
  if (res.error !== undefined) {
    throw new Error(res.error);
  }
}

export async function addCardToDeck(
  deckName: string,
  hanja: string | null,
  hangul: string
): Promise<void> {
  let query = `INSERT INTO tags 
    (hanja, hangul, name)
    VALUES
    (NULL, '${hangul}', '${deckName}') ON CONFLICT DO NOTHING;`;
  if (hanja !== null) {
    query = `INSERT INTO tags 
    (hanja, hangul, name)
    VALUES
    (${buildHanjaString(
      hanja
    )}, '${hangul}', '${deckName}') ON CONFLICT DO NOTHING;`;
  }
  const res = await queryDictionary(query);
  if (res.error !== undefined) {
    throw new Error(res.error);
  }
}

export async function removeCardFromDeck(
  deckName: string,
  hanja: string | null,
  hangul: string
): Promise<void> {
  const query = `DELETE FROM tags 
    WHERE ${buildHanjaString(
      hanja
    )} AND hangul = '${hangul}' AND name = '${deckName}';`;
  const res = await queryDictionary(query);
  if (res.error !== undefined) {
    throw new Error(res.error);
  }
}

export async function dumpUserData(): Promise<UserDataDump> {
  let query = `SELECT hanja, hangul, interval, easiness_factor, last_reviewed FROM reviews;`;
  let res = await queryDictionary(query);
  if (res.error !== undefined) {
    throw new Error(res.error);
  }
  const dump: UserDataDump = {
    reviews: {
      hanja: [],
      hangul: [],
      interval: [],
      easinessFactor: [],
      lastReviewed: [],
    },
    tags: {
      hanja: [],
      hangul: [],
      name: [],
    },
    extra_words: {
      hanja: [],
      hangul: [],
      english: [],
    },
  };
  for (const elem of res.values) {
    dump.reviews.hanja.push(elem[0]);
    dump.reviews.hangul.push(elem[1]);
    dump.reviews.interval.push(elem[2]);
    dump.reviews.easinessFactor.push(elem[3]);
    dump.reviews.lastReviewed.push(elem[4]);
  }
  query = `SELECT hanja, hangul, name FROM tags;`;
  res = await queryDictionary(query);
  if (res.error !== undefined) {
    throw new Error(res.error);
  }
  for (const elem of res.values) {
    dump.tags.hanja.push(elem[0]);
    dump.tags.hangul.push(elem[1]);
    dump.tags.name.push(elem[2]);
  }
  query = `SELECT hanja, hangul, english FROM word_list WHERE word_type = 'custom';`;
  res = await queryDictionary(query);
  for (const elem of res.values) {
    dump.extra_words.hanja.push(elem[0]);
    dump.extra_words.hangul.push(elem[1]);
    dump.extra_words.english.push(elem[2]);
  }
  return dump;
}

export async function importUserDataDump(dump: UserDataDump): Promise<void> {
  let i = 0;
  let query = "BEGIN;\n";
  if (dump.extra_words.english.length > 0) {
    query +=
      "INSERT INTO word_list(hanja, hangul, english, word_type) VALUES\n";
    while (i < dump.extra_words.hanja.length) {
      query += `('${dump.extra_words.hanja}', '${dump.extra_words.hangul[i]}', '${dump.extra_words.english[i]}')`;
      if (i + 1 < dump.reviews.hanja.length) {
        query += ",\n";
      } else {
        query += "\n";
      }
      i++;
    }
    query += `
  ON CONFLICT(hanja, hangul, english) DO NOTHING;
    `;
  }

  query +=
    "INSERT INTO reviews(hanja, hangul, interval, easiness_factor, last_reviewed) VALUES\n";
  while (i < dump.reviews.hanja.length) {
    query += `(${buildHanjaString(dump.reviews.hanja[i])}, '${
      dump.reviews.hangul[i]
    }', ${dump.reviews.interval[i]}, ${dump.reviews.easinessFactor[i]}, '${
      dump.reviews.lastReviewed[i]
    }')`;
    if (i + 1 < dump.reviews.hanja.length) {
      query += ",\n";
    } else {
      query += "\n";
    }
    i++;
  }
  query += `
  ON CONFLICT(hanja, hangul) DO UPDATE SET
    interval=excluded.interval,
    easiness_factor=excluded.easiness_factor,
    last_reviewed=excluded.last_reviewed
  WHERE excluded.hanja = reviews.hanja 
    AND excluded.hangul = reviews.hangul;
    `;
  i = 0;
  query += "DELETE FROM tags;\n";
  query += "INSERT INTO tags(hanja, hangul, name) VALUES\n";
  while (i < dump.tags.hanja.length) {
    query += `(${buildHanjaString(dump.tags.hanja[i])}, '${
      dump.tags.hangul[i]
    }', '${dump.tags.name[i]}')`;
    if (i + 1 < dump.tags.hanja.length) {
      query += `,
        `;
    } else {
      query += ";\n";
    }
    i++;
  }
  query += "COMMIT;\n";
  const res = await queryDictionary(query);
  if (res.error !== undefined) {
    throw new Error(res.error);
  }
}
