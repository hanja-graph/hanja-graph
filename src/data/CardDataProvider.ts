import { queryDictionary, QueryResponse } from "../db/CardDatabase.js";
import {
  FSRSCard,
  State,
  newCard,
  cardFromLegacyReview,
  parseSqlDateTime,
  formatSqlDateTime,
} from "../scheduler/FSRS";
import wordListScheme from "../assets//schemas/word_list.sql?raw";
import japaneseWordListSchema from "../assets//schemas/japanese_word_list.sql?raw";
import chineseWordListSchema from "../assets//schemas/chinese_word_list.sql?raw";
import vietnameseWordListSchema from "../assets//schemas/vietnamese_word_list.sql?raw";
import hanjaReadingsSchema from "../assets//schemas/hanja_readings.sql?raw";
import koreanExampleSentencesSchema from "../assets//schemas/korean_example_sentences.sql?raw";
import japaneseExampleSentencesSchema from "../assets//schemas/japanese_example_sentences.sql?raw";
import chineseExampleSentencesSchema from "../assets//schemas/chinese_example_sentences.sql?raw";
import vietnameseExampleSentencesSchema from "../assets//schemas/vietnamese_example_sentences.sql?raw";


import radicalsSchema from "../assets//schemas/radicals.sql?raw";
import tagsSchema from "../assets//schemas/tags.sql?raw";
import reviewsSchema from "../assets//schemas/reviews.sql?raw";
import settingsSchema from "../assets//schemas/settings.sql?raw";


import radicalsData from "../assets//sources/bravender/radicals.sql?raw";
import tagsData from "../assets//sources/john/tags.sql?raw";
import reviewsData from "../assets//sources/john/reviews.sql?raw";

import { fetchGzipSeed } from "./seedAssets.js";
import hanjaReadingsSeedUrl from "../assets/sources/unihan/hanja_readings.sql.gz?url";
import koreanExampleSentencesSeedUrl from "../assets/sources/krdict/korean_example_sentences.sql.gz?url";
import japaneseExampleSentencesSeedUrl from "../assets/sources/openjlpt/japanese_example_sentences.sql.gz?url";
import chineseExampleSentencesSeedUrl from "../assets/sources/wiktextract/chinese_example_sentences.sql.gz?url";
import vietnameseExampleSentencesSeedUrl from "../assets/sources/wiktextract/vietnamese_example_sentences.sql.gz?url";








import {
  getWordListSeedSql,
  WORD_LIST_SOURCES,
  WORD_LIST_SOURCE_RANK_SQL,
} from "./wordListSource.js";
import {
  getJapaneseWordListSeedSql,
  JAPANESE_WORD_LIST_SOURCES,
  JAPANESE_WORD_LIST_SOURCE_RANK_SQL,
} from "./japaneseWordListSource.js";
import {
  getChineseWordListSeedSql,
  CHINESE_WORD_LIST_SOURCES,
  CHINESE_WORD_LIST_SOURCE_RANK_SQL,
} from "./chineseWordListSource.js";
import {
  getVietnameseWordListSeedSql,
  VIETNAMESE_WORD_LIST_SOURCES,
  VIETNAMESE_WORD_LIST_SOURCE_RANK_SQL,
} from "./vietnameseWordListSource.js";
import { KANJI_VARIANT_PAIRS } from "./kanjiVariantMap.js";

/**
 * Lazy loaders for the large seed SQL files. Seeds are only needed when a
 * table's probe query finds it missing, so the compressed seed assets are
 * fetched on demand instead of being inlined into the entry chunk (together
 * the word-list and example-sentence seeds account for ~90 MB of the bundle
 * otherwise). Each loader downloads and decompresses its own gzip asset at
 * run time, only when seeding runs.
 */
const loadHanjaReadingsData = (): Promise<string> =>
  fetchGzipSeed(hanjaReadingsSeedUrl);

const loadKoreanExampleSentencesData = (): Promise<string> =>
  fetchGzipSeed(koreanExampleSentencesSeedUrl);

const loadJapaneseExampleSentencesData = (): Promise<string> =>
  fetchGzipSeed(japaneseExampleSentencesSeedUrl);

const loadChineseExampleSentencesData = (): Promise<string> =>
  fetchGzipSeed(chineseExampleSentencesSeedUrl);

const loadVietnameseExampleSentencesData = (): Promise<string> =>
  fetchGzipSeed(vietnameseExampleSentencesSeedUrl);

/**
 * In-memory cache for queries against the relatively immutable seed data
 * (word_list, japanese_word_list, chinese_word_list, hanja_readings). Keyed by
 * the exact SQL text. Only successful responses are cached; errors are never
 * stored, so a failed lookup is simply retried.
 *
 * User-mutable tables (custom/extra words, tags, reviews, settings) must NOT
 * go through this cache. Any write that could change a seed-derived lookup —
 * addWord, importUserDataDump, a database reset or import — calls
 * invalidateSeedQueryCache() so the next query re-reads from SQLite.
 */
const seedQueryCache = new Map<string, QueryResponse>();

/**
 * Runs a dictionary query, returning a cached result when one exists.
 * Intended for seed-data lookups that do not change within a session.
 */
async function cachedSeedQuery(query: string): Promise<QueryResponse> {
  const cached = seedQueryCache.get(query);
  if (cached !== undefined) {
    return cached;
  }
  const result = await queryDictionary(query);
  if (result.error === undefined) {
    seedQueryCache.set(query, result);
  }
  return result;
}

/**
 * Clears the seed-query cache. Call after any operation that mutates
 * seed-derived data so subsequent lookups re-read from the database.
 */
export function invalidateSeedQueryCache(): void {
  seedQueryCache.clear();
}

/**
 * Progress report for one step of `initializeAndSeedDictionary`. The
 * loading view uses this to explain what is going on: `seeding` turns
 * true only after the step's probe query has determined that the table
 * actually needs to be populated from seed data.
 */
export interface SeedProgress {
  /** 1-based index of the step that was just reported. */
  readonly step: number;
  /** Total number of steps in initialization. */
  readonly total: number;
  /** Human-readable name of the step, e.g. "Japanese words". */
  readonly label: string;
  /** True when this step is actually inserting seed data. */
  readonly seeding: boolean;
}

/** Optional callback receiving progress updates during initialization. */
export type SeedProgressCallback = (progress: SeedProgress) => void;

export const loadTable = async (
  schema: any,
  dataSources: Array<string | (() => Promise<string>)>,
  probeQuery: string,
  onProbe?: (seeding: boolean) => void
) => {
  let selectFromHanjasResult = await queryDictionary(probeQuery);
  // Report before the (potentially slow) seed inserts so the loading view
  // can explain itself while the work is in flight.
  onProbe?.(Boolean(selectFromHanjasResult.error));
  if (selectFromHanjasResult.error) {
    let seedResult = await queryDictionary(schema);
    if (seedResult.error) {
      throw new Error(`Schema seeding failed: ${seedResult.error}`);
    }
    for (const dataSource of dataSources) {
      // Data sources may be lazy loaders so the seed SQL is only fetched
      // when the probe actually found the table missing.
      const sql =
        typeof dataSource === "function" ? await dataSource() : dataSource;
      seedResult = await queryDictionary(sql);
      if (seedResult.error) {
        throw new Error(`Data seeding failed: ${seedResult.error}`);
      }
    }
  } else {
    console.log("no need to seed");
  }
  selectFromHanjasResult = await queryDictionary(probeQuery);
  if (selectFromHanjasResult.error) {
    throw new Error(
      `Seeding failed; after seeding, we got error ${selectFromHanjasResult.error}`
    );
  }
};

/**
 * Sort rank of a source name within its dictionary family (0 = most
 * curated). Unknown sources sort last so they never crowd out curated
 * glosses.
 */
const sourceRankIn = (
  sources: ReadonlyArray<string>,
  source: string
): number => {
  const index = sources.indexOf(source);
  return index === -1 ? 999 : index;
};

export const wordRelevanceSort = (a: Word, b: Word) => {
  // Most-curated source first; equal ranks fall through to the rules below.
  const rankDiff = a.sourceRank - b.sourceRank;
  if (rankDiff !== 0) {
    return rankDiff;
  }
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

export const initializeAndSeedDictionary = async (
  onProgress?: SeedProgressCallback
) => {
  // The enabled-language setting decides which word lists get seeded. On a
  // fresh database the settings table does not exist yet, so this safely
  // falls back to the defaults (Korean only) and the Japanese/Chinese steps
  // are skipped until the user enables those languages in Settings.
  const enabledLanguages = await getEnabledLanguages();
  // Radicals, Hanja definitions, Hanja words, Korean example sentences,
  // decks, settings, and reviews always run; Japanese, Chinese, and
  // Vietnamese words and example sentences only when enabled. Each step
  // reports its progress once its probe query has decided whether seeding
  // is needed.
  const totalSteps =
    7 +
    (enabledLanguages.includes("jp") ? 2 : 0) +
    (enabledLanguages.includes("cn") ? 2 : 0) +
    (enabledLanguages.includes("vn") ? 2 : 0);
  let step = 0;
  const report = (label: string, seeding: boolean) => {
    step += 1;
    onProgress?.({ step, total: totalSteps, label, seeding });
  };

  console.log("Seeding radicals");
  await loadTable(
    radicalsSchema,
    [radicalsData],
    "SELECT * FROM radicals LIMIT 1;",
    (seeding) => report("Radicals", seeding)
  );
  console.log("Seeding English Hanja definitions.");
  // Migration: databases created before the `vietnamese` column existed hold
  // a schema without it. The table is fully regenerable from the committed
  // seed, so drop it and let loadTable re-seed with the current schema.
  const hanjaReadingsTableInfo = await queryDictionary(
    "PRAGMA table_info(hanja_readings);"
  );
  const hanjaReadingsTableRows: Array<Array<any>> =
    hanjaReadingsTableInfo.values ?? [];
  const hanjaReadingsTableExists = hanjaReadingsTableRows.length > 0;
  const hanjaReadingsHasVietnamese = hanjaReadingsTableRows.some(
    (row) => row[1] === "vietnamese"
  );
  if (hanjaReadingsTableExists && !hanjaReadingsHasVietnamese) {
    console.log(
      "Migrating hanja_readings: dropping pre-vietnamese table to re-seed."
    );
    await queryDictionary("DROP TABLE IF EXISTS hanja_readings;");
  }
  await loadTable(
    hanjaReadingsSchema,
    [loadHanjaReadingsData],
    "SELECT * FROM hanja_readings LIMIT 1;",
    (seeding) => report("English Hanja definitions", seeding)
  );
  console.log("Seeding hanja words.");
  // Migration: databases created before the `source` column existed hold a
  // schema without it. The table is fully regenerable from the committed
  // seeds, so drop it and let loadTable re-seed with the current schema.
  const wordListTableInfo = await queryDictionary(
    "PRAGMA table_info(word_list);"
  );
  const wordListTableRows: Array<Array<any>> = wordListTableInfo.values ?? [];
  const wordListTableExists = wordListTableRows.length > 0;
  const wordListHasSource = wordListTableRows.some(
    (row) => row[1] === "source"
  );
  if (wordListTableExists && !wordListHasSource) {
    console.log(
      "Migrating word_list: dropping pre-source table to re-seed all sources."
    );
    await queryDictionary("DROP TABLE IF EXISTS word_list;");
  }
  console.log(`Seeding word_list from ${WORD_LIST_SOURCES.join(", ")}.`);
  await loadTable(
    wordListScheme,
    WORD_LIST_SOURCES.map((source) => () => getWordListSeedSql(source)),
    "SELECT * FROM word_list LIMIT 1;",
    (seeding) => report("Hanja words", seeding)
  );

  if (enabledLanguages.includes("jp")) {
    console.log("Seeding Japanese words.");
    await seedJapaneseWordList((seeding) => report("Japanese words", seeding));
    console.log("Seeding Japanese example sentences.");
    await seedJapaneseExampleSentences(
      (seeding) => report("Japanese example sentences", seeding)
    );
  }

  if (enabledLanguages.includes("cn")) {
    console.log("Seeding Chinese words.");
    await seedChineseWordList((seeding) => report("Chinese words", seeding));
    console.log("Seeding Chinese example sentences.");
    await seedChineseExampleSentences(
      (seeding) => report("Chinese example sentences", seeding)
    );
  }

  if (enabledLanguages.includes("vn")) {
    console.log("Seeding Vietnamese words.");
    await seedVietnameseWordList((seeding) => report("Vietnamese words", seeding));
    console.log("Seeding Vietnamese example sentences.");
    await seedVietnameseExampleSentences(
      (seeding) => report("Vietnamese example sentences", seeding)
    );
  }

  // Korean example sentences are unconditional: Korean can never be
  // disabled, so the table is always seeded (and the word view always
  // shows 용례 for Korean words).
  console.log("Seeding Korean example sentences.");
  await seedKoreanExampleSentences(
    (seeding) => report("Korean example sentences", seeding)
  );

  console.log("Seeding tags.");
  await loadTable(
    tagsSchema,
    [tagsData],
    "SELECT * FROM tags LIMIT 1;",
    (seeding) => report("Decks", seeding)
  );
  // Migration: the app's initial default deck was renamed from "default" to
  // "cards". Rename any surviving rows; OR IGNORE skips rows that would
  // collide with an existing "cards" row for the same card (the UNIQUE
  // constraint lets a card live in only one deck).
  const deckRenameResult = await queryDictionary(
    "UPDATE OR IGNORE tags SET name = 'cards' WHERE name = 'default';"
  );
  if (deckRenameResult.error !== undefined) {
    throw new Error(
      `deck rename migration failed: ${deckRenameResult.error}`
    );
  }

  console.log("Seeding settings.");
  // Key/value store for app-level preferences (currently just the default
  // deck name). Nothing to seed: the table starts empty and
  // getDefaultDeckName falls back to DEFAULT_DECK_NAME until the user
  // picks a deck from the word-view deck menu.
  await loadTable(
    settingsSchema,
    [],
    "SELECT * FROM settings LIMIT 1;",
    (seeding) => report("Settings", seeding)
  );
  // Migration: databases created before the iCloud sync feature hold a
  // `settings` table without the `updated_at` column. Adding a nullable
  // trailing column is a simple ALTER; existing rows stay NULL (treated as
  // "oldest" by the merge logic) until they are written again.
  const settingsTableInfo = await queryDictionary(
    "PRAGMA table_info(settings);"
  );
  if (settingsTableInfo.error !== undefined) {
    throw new Error(`settings probe failed: ${settingsTableInfo.error}`);
  }
  const settingsTableRows: Array<Array<any>> = settingsTableInfo.values ?? [];
  const settingsHasUpdatedAt = settingsTableRows.some(
    (row) => row[1] === "updated_at"
  );
  if (settingsTableRows.length > 0 && !settingsHasUpdatedAt) {
    console.log(
      "Migrating settings: adding the updated_at column (existing rows stay NULL)."
    );
    const alterResult = await queryDictionary(
      "ALTER TABLE settings ADD COLUMN updated_at TEXT;"
    );
    if (alterResult.error !== undefined) {
      throw new Error(
        `settings migration failed to add updated_at: ${alterResult.error}`
      );
    }
  }

  console.log("Seeding reviews.");
  // Migration: databases created before the FSRS-4.5 rewrite hold a legacy
  // SM-2 `reviews` table (interval/easiness_factor columns). SQLite cannot
  // portably drop NOT NULL columns, so rebuild the table: copy the surviving
  // rows through cardFromLegacyReview, then swap the tables. Runs at most
  // once per database; on databases with the current schema the probe finds
  // the stability column and this is skipped.
  const reviewsTableInfo = await queryDictionary("PRAGMA table_info(reviews);");
  if (reviewsTableInfo.error !== undefined) {
    throw new Error(`reviews probe failed: ${reviewsTableInfo.error}`);
  }
  const reviewsTableRows: Array<Array<any>> = reviewsTableInfo.values ?? [];
  const reviewsTableExists = reviewsTableRows.length > 0;
  const reviewsHasStability = reviewsTableRows.some(
    (row) => row[1] === "stability"
  );
  if (reviewsTableExists && !reviewsHasStability) {
    console.log(
      "Migrating reviews: rebuilding legacy SM-2 table with FSRS-4.5 columns."
    );
    // Build the replacement with the canonical schema under a staging name
    // so the DDL stays in one place.
    await queryDictionary("DROP TABLE IF EXISTS reviews_new;");
    const stagingSchema = reviewsSchema.replace(
      "CREATE TABLE reviews(",
      "CREATE TABLE reviews_new("
    );
    const createResult = await queryDictionary(stagingSchema);
    if (createResult.error !== undefined) {
      throw new Error(
        `reviews migration failed to create staging table: ${createResult.error}`
      );
    }
    const legacyReviews = await queryDictionary(
      "SELECT hanja, hangul, interval, last_reviewed FROM reviews;"
    );
    if (legacyReviews.error !== undefined) {
      throw new Error(
        `reviews migration failed to read legacy rows: ${legacyReviews.error}`
      );
    }
    const legacyValues: Array<string> = [];
    for (const elem of legacyReviews.values ?? []) {
      // elem[0] hanja, elem[1] hangul, elem[2] interval, elem[3] last_reviewed.
      const card = cardFromLegacyReview(elem[2], elem[3]);
      legacyValues.push(
        `(${buildHanjaString(elem[0])}, '${elem[1]}', ${card.state}, ${
          card.step === null ? "NULL" : card.step
        }, ${card.stability === null ? "NULL" : card.stability}, ${
          card.difficulty === null ? "NULL" : card.difficulty
        }, '${formatSqlDateTime(card.due)}', ${
          card.lastReview === null
            ? "NULL"
            : `'${formatSqlDateTime(card.lastReview)}'`
        })`
      );
    }
    if (legacyValues.length > 0) {
      const copyResult = await queryDictionary(
        `INSERT INTO reviews_new(hanja, hangul, state, step, stability, difficulty, due, last_reviewed) VALUES
${legacyValues.join(",\n")};`
      );
      if (copyResult.error !== undefined) {
        throw new Error(
          `reviews migration failed to copy legacy rows: ${copyResult.error}`
        );
      }
    }
    const swapResult = await queryDictionary(
      "DROP TABLE reviews;ALTER TABLE reviews_new RENAME TO reviews;"
    );
    if (swapResult.error !== undefined) {
      throw new Error(`reviews migration failed to swap tables: ${swapResult.error}`);
    }
  }
  // Migration: databases created before per-mode review stores hold a
  // `reviews` table without the `mode` column. Rebuild it the same way as
  // above — copy every row through as mode 'backward' (the mode that
  // predates the feature), then swap the tables.
  const reviewsModeInfo = await queryDictionary("PRAGMA table_info(reviews);");
  if (reviewsModeInfo.error !== undefined) {
    throw new Error(`reviews mode probe failed: ${reviewsModeInfo.error}`);
  }
  const reviewsModeRows: Array<Array<any>> = reviewsModeInfo.values ?? [];
  const reviewsHasMode = reviewsModeRows.some((row) => row[1] === "mode");
  if (reviewsModeRows.length > 0 && !reviewsHasMode) {
    console.log(
      "Migrating reviews: adding the mode column (legacy rows become 'backward')."
    );
    await queryDictionary("DROP TABLE IF EXISTS reviews_new;");
    const stagingSchema = reviewsSchema.replace(
      "CREATE TABLE reviews(",
      "CREATE TABLE reviews_new("
    );
    const createResult = await queryDictionary(stagingSchema);
    if (createResult.error !== undefined) {
      throw new Error(
        `reviews mode migration failed to create staging table: ${createResult.error}`
      );
    }
    const preModeReviews = await queryDictionary(
      "SELECT hanja, hangul, state, step, stability, difficulty, due, last_reviewed FROM reviews;"
    );
    if (preModeReviews.error !== undefined) {
      throw new Error(
        `reviews mode migration failed to read rows: ${preModeReviews.error}`
      );
    }
    const preModeValues: Array<string> = [];
    for (const elem of preModeReviews.values ?? []) {
      // elem[0] hanja, elem[1] hangul, elem[2] state, elem[3] step,
      // elem[4] stability, elem[5] difficulty, elem[6] due,
      // elem[7] last_reviewed. The datetime columns arrive as the raw
      // 'YYYY-MM-DD HH:MM:SS' strings SQLite already stores them in; they
      // are NOT Date objects, so they pass through verbatim (running them
      // through formatSqlDateTime would throw).
      preModeValues.push(
        `(${buildHanjaString(elem[0])}, '${elem[1]}', 'backward', ${elem[2]}, ${
          elem[3] === null ? "NULL" : elem[3]
        }, ${elem[4] === null ? "NULL" : elem[4]}, ${
          elem[5] === null ? "NULL" : elem[5]
        }, '${elem[6]}', ${
          elem[7] === null || elem[7] === undefined
            ? "NULL"
            : `'${elem[7]}'`
        })`
      );
    }
    if (preModeValues.length > 0) {
      const copyResult = await queryDictionary(
        `INSERT INTO reviews_new(hanja, hangul, mode, state, step, stability, difficulty, due, last_reviewed) VALUES
${preModeValues.join(",\n")};`
      );
      if (copyResult.error !== undefined) {
        throw new Error(
          `reviews mode migration failed to copy rows: ${copyResult.error}`
        );
      }
    }
    const swapResult = await queryDictionary(
      "DROP TABLE reviews;ALTER TABLE reviews_new RENAME TO reviews;"
    );
    if (swapResult.error !== undefined) {
      throw new Error(
        `reviews mode migration failed to swap tables: ${swapResult.error}`
      );
    }
  }
  await loadTable(
    reviewsSchema,
    [reviewsData],
    "SELECT * FROM reviews LIMIT 1;",
    (seeding) => report("Reviews", seeding)
  );
  console.log("Done seeding all.");
};

/**
 * Seeds the Japanese word list if it is missing or still holds a legacy
 * pre-source schema. Idempotent: loadTable's probe leaves an existing,
 * current table untouched. Runs during initialization when Japanese is an
 * enabled language, and on demand when the user enables it in Settings.
 */
async function seedJapaneseWordList(
  onProbe?: (seeding: boolean) => void
): Promise<void> {
  // Migration: databases created before `priority`/`source` existed hold an
  // older `japanese_word_list`. The table is fully regenerable from the
  // committed seeds, so drop it and let loadTable re-seed with the current
  // schema.
  const japaneseTableInfo = await queryDictionary(
    "PRAGMA table_info(japanese_word_list);"
  );
  const japaneseTableRows: Array<Array<any>> = japaneseTableInfo.values ?? [];
  const japaneseTableExists = japaneseTableRows.length > 0;
  const hasPriorityColumn = japaneseTableRows.some(
    (row) => row[1] === "priority"
  );
  const hasSourceColumn = japaneseTableRows.some(
    (row) => row[1] === "source"
  );
  if (japaneseTableExists && (!hasPriorityColumn || !hasSourceColumn)) {
    console.log(
      "Migrating japanese_word_list: dropping pre-source table to re-seed all sources."
    );
    await queryDictionary("DROP TABLE IF EXISTS japanese_word_list;");
  }
  console.log(
    `Seeding japanese_word_list from ${JAPANESE_WORD_LIST_SOURCES.join(", ")}.`
  );
  await loadTable(
    japaneseWordListSchema,
    JAPANESE_WORD_LIST_SOURCES.map((source) => () => getJapaneseWordListSeedSql(source)),
    "SELECT * FROM japanese_word_list LIMIT 1;",
    onProbe
  );
}

/**
 * Seeds the Chinese word list if it is missing. Idempotent, like
 * seedJapaneseWordList; runs when Chinese is an enabled language.
 */
async function seedChineseWordList(
  onProbe?: (seeding: boolean) => void
): Promise<void> {
  // The table is new, so there is no legacy variant to migrate: loadTable's
  // probe seeds it on first run and leaves it untouched afterwards.
  console.log(
    `Seeding chinese_word_list from ${CHINESE_WORD_LIST_SOURCES.join(", ")}.`
  );
  await loadTable(
    chineseWordListSchema,
    CHINESE_WORD_LIST_SOURCES.map((source) => () => getChineseWordListSeedSql(source)),
    "SELECT * FROM chinese_word_list LIMIT 1;",
    onProbe
  );
}

async function seedVietnameseWordList(
  onProbe?: (seeding: boolean) => void
): Promise<void> {
  // The table is new, so there is no legacy variant to migrate: loadTable's
  // probe seeds it on first run and leaves it untouched afterwards.
  console.log(
    `Seeding vietnamese_word_list from ${VIETNAMESE_WORD_LIST_SOURCES.join(", ")}.`
  );
  await loadTable(
    vietnameseWordListSchema,
    VIETNAMESE_WORD_LIST_SOURCES.map((source) => () => getVietnameseWordListSeedSql(source)),
    "SELECT * FROM vietnamese_word_list LIMIT 1;",
    onProbe
  );
}

/**
 * Seeds the Korean example sentences (한국어기초사전 용례) if the table is
 * missing. Idempotent, like the word-list seeders; unlike them this always
 * runs during initialization, because Korean can never be disabled.
 */
async function seedKoreanExampleSentences(
  onProbe?: (seeding: boolean) => void
): Promise<void> {
  // The table is new, so there is no legacy variant to migrate: loadTable's
  // probe seeds it on first run and leaves it untouched afterwards.
  await loadTable(
    koreanExampleSentencesSchema,
    [loadKoreanExampleSentencesData],
    "SELECT * FROM korean_example_sentences LIMIT 1;",
    onProbe
  );
}

/**
 * Seeds the Japanese example sentences (OpenJLPT) if the table is missing.
 * Idempotent, like seedJapaneseWordList; runs when Japanese is enabled.
 */
async function seedJapaneseExampleSentences(
  onProbe?: (seeding: boolean) => void
): Promise<void> {
  await loadTable(
    japaneseExampleSentencesSchema,
    [loadJapaneseExampleSentencesData],
    "SELECT * FROM japanese_example_sentences LIMIT 1;",
    onProbe
  );
}

/**
 * Seeds the Chinese example sentences (Wiktionary + Tatoeba) if the table
 * is missing. Idempotent, like seedChineseWordList; runs when Chinese is
 * enabled.
 */
async function seedChineseExampleSentences(
  onProbe?: (seeding: boolean) => void
): Promise<void> {
  await loadTable(
    chineseExampleSentencesSchema,
    [loadChineseExampleSentencesData],
    "SELECT * FROM chinese_example_sentences LIMIT 1;",
    onProbe
  );
}

/**
 * Seeds the Vietnamese example sentences (Wiktionary + Tatoeba) if the
 * table is missing. Idempotent, like seedVietnameseWordList; runs when
 * Vietnamese is enabled.
 */
async function seedVietnameseExampleSentences(
  onProbe?: (seeding: boolean) => void
): Promise<void> {
  await loadTable(
    vietnameseExampleSentencesSchema,
    [loadVietnameseExampleSentencesData],
    "SELECT * FROM vietnamese_example_sentences LIMIT 1;",
    onProbe
  );
}

function assertCharacter(maybeCharacter: string) {
  if (maybeCharacter.length != 1) {
    throw new Error("Is not a character");
  }
}

/**
 * One dictionary's gloss for a word. A word that appears in several sources
 * carries one gloss per source; `Word.glosses` lists them in source-priority
 * order (most curated first).
 */
export interface WordGloss {
  readonly source: string;
  readonly english: string;
}

/**
 * Which dictionary a word came from. Korean words carry their reading in
 * `hangul` with `language` undefined; Japanese words carry kana in
 * `reading`/`hangul` and pass "jp"; Chinese words carry pinyin in
 * `reading`/`hangul` and pass "cn"; Vietnamese words carry Hán-Việt
 * readings in `reading`/`hangul` and pass "vn". Without the explicit
 * discriminator, `reading !== undefined` would classify pinyin as kana.
 */
export type WordLanguage = "kr" | "jp" | "cn" | "vn";

export class Word {
  constructor(
    readonly hanja: string | null,
    readonly hangul: string,
    readonly english: string,
    readonly reading?: string,
    readonly priority?: number,
    readonly source?: string,
    readonly glosses?: ReadonlyArray<WordGloss>,
    readonly language?: WordLanguage
  ) {}

  /**
   * Japanese words carry their kana reading in `reading` (and repeat it in
   * `hangul` so the shared sorting/aggregation code keeps working); Korean
   * words leave `reading` undefined; Chinese words carry their pinyin in
   * `reading` and are distinguished by the explicit `language` field.
   *
   * `priority` is a commonness score (higher = more common) used to rank
   * Japanese search results; Korean and Chinese words leave it undefined
   * (CC-CEDICT has no frequency data).
   *
   * `source` is the dictionary the word came from (e.g. "krdict", "jmdict",
   * "cedict"); words merged across sources keep the most curated one here and
   * carry the full per-source breakdown in `glosses`.
   */
  public get isJapanese(): boolean {
    return this.language === "jp";
  }

  public get isKorean(): boolean {
    return this.language === "kr" || this.language === undefined;
  }

  public get isChinese(): boolean {
    return this.language === "cn";
  }

  public get isVietnamese(): boolean {
    return this.language === "vn";
  }

  /** The two-letter route segment for this word's language. */
  public get lang(): WordLanguage {
    return this.language ?? "kr";
  }

  public get hanjaHangul() {
    if (this.hanja !== null) {
      return `${this.hanja}${this.hangul}`;
    } else {
      return `${this.hangul}`;
    }
  }

  /**
   * Sort rank of this word's source (0 = most curated). Words with no known
   * source, or with a source outside the known families, sort last.
   */
  public get sourceRank(): number {
    if (this.source === undefined) {
      return 999;
    }
    const sources = this.isJapanese
      ? JAPANESE_WORD_LIST_SOURCES
      : this.isChinese
        ? CHINESE_WORD_LIST_SOURCES
        : this.isVietnamese
          ? VIETNAMESE_WORD_LIST_SOURCES
          : WORD_LIST_SOURCES;
    return sourceRankIn(sources, this.source);
  }
}

/**
 * Fields collected for one word while unpacking query rows. `script` is the
 * word's reading column value (hangul for Korean, kana for Japanese); the
 * caller's `makeWord` decides how to map it onto a `Word`.
 */
interface UnpackedWordFields {
  readonly hanja: string | null;
  readonly script: string;
  readonly english: string;
  readonly priority?: number;
  readonly source?: string;
  readonly glosses?: ReadonlyArray<WordGloss>;
}

/**
 * Index of a column by name, falling back to the positional index the
 * queries have always used (hanja 0, script 1, english 2) when the name is
 * absent. Priority and source have no positional fallback: a query that does
 * not select them simply leaves them undefined.
 */
const columnIndex = (
  columns: Array<string> | undefined,
  name: string,
  positionalFallback: number
): number => {
  const index = columns?.indexOf(name) ?? -1;
  return index === -1 ? positionalFallback : index;
};

const hasColumn = (
  columns: Array<string> | undefined,
  name: string
): boolean => (columns?.indexOf(name) ?? -1) !== -1;

const unpackWordValues = (
  queryResult: QueryResponse,
  makeWord: (fields: UnpackedWordFields) => Word,
  sourceRank: (source: string) => number
): Array<Word> => {
  const hanjaIndex = columnIndex(queryResult.columns, "hanja", 0);
  const scriptIndex = columnIndex(queryResult.columns, "hangul", 1);
  // Japanese rows name the reading column `reading`; Korean rows `hangul`.
  const scriptColumnIndex = hasColumn(queryResult.columns, "hangul")
    ? scriptIndex
    : columnIndex(queryResult.columns, "reading", 1);
  const englishIndex = columnIndex(queryResult.columns, "english", 2);
  const priorityIndex = hasColumn(queryResult.columns, "priority")
    ? queryResult.columns!.indexOf("priority")
    : -1;
  const sourceIndex = hasColumn(queryResult.columns, "source")
    ? queryResult.columns!.indexOf("source")
    : -1;

  const words: Array<Word> = [];
  // hanja -> script -> source -> glosses (insertion order preserved per
  // source). Rows without a source column collapse into the "" bucket.
  const glossMap: Map<string, Map<string, Map<string, Set<string>>>> =
    new Map();
  // Tracks the highest priority per (hanja, script) pair so Japanese search
  // results can be ranked by commonness. Korean rows have no priority column
  // and simply leave it undefined.
  const priorityMap: Map<string, Map<string, number>> = new Map();
  for (const res of queryResult.values) {
    const hanja = res[hanjaIndex];
    const script = res[scriptColumnIndex];
    const english = res[englishIndex];
    const priority = priorityIndex === -1 ? undefined : res[priorityIndex];
    const source = sourceIndex === -1 ? "" : res[sourceIndex];
    let scriptMap = glossMap.get(hanja);
    if (scriptMap === undefined) {
      scriptMap = new Map();
      glossMap.set(hanja, scriptMap);
    }
    let sourceGlossMap = scriptMap.get(script);
    if (sourceGlossMap === undefined) {
      sourceGlossMap = new Map();
      scriptMap.set(script, sourceGlossMap);
    }
    let englishSet = sourceGlossMap.get(source);
    if (englishSet === undefined) {
      englishSet = new Set();
      sourceGlossMap.set(source, englishSet);
    }
    englishSet.add(english);
    if (priority !== undefined && priority !== null) {
      let hangulPriorityMap: Map<string, number> = new Map();
      if (priorityMap.has(hanja)) {
        hangulPriorityMap = priorityMap.get(hanja)!;
      }
      hangulPriorityMap.set(
        script,
        Math.max(hangulPriorityMap.get(script) ?? 0, priority)
      );
      priorityMap.set(hanja, hangulPriorityMap);
    }
  }
  for (const [hanja, scriptMap] of glossMap) {
    for (const [script, sourceGlossMap] of scriptMap) {
      // Order sources by dictionary priority so the aggregated gloss string
      // reads most-curated first.
      const sources = Array.from(sourceGlossMap.keys()).sort(
        (a, b) => sourceRank(a) - sourceRank(b)
      );
      const glosses: Array<WordGloss> = [];
      let englishString = "";
      for (const source of sources) {
        const glossSet = sourceGlossMap.get(source)!;
        let glossString = "";
        let i = 0;
        for (const englishDef of glossSet) {
          glossString += englishDef;
          i++;
          if (i < glossSet.size) {
            glossString += ", ";
          }
        }
        if (source !== "") {
          glosses.push({ source: source, english: glossString });
        }
        if (englishString !== "") {
          englishString += ", ";
        }
        englishString += glossString;
      }
      const priority = priorityMap.get(hanja)?.get(script);
      const primarySource =
        sourceIndex === -1 || glosses.length === 0
          ? undefined
          : glosses[0].source;
      words.push(
        makeWord({
          hanja: hanja,
          script: script,
          english: englishString,
          priority: priority,
          source: primarySource,
          glosses: glosses.length > 0 ? glosses : undefined,
        })
      );
    }
  }
  return words;
};

const unpackWordsFromQuery = (queryResult: QueryResponse) =>
  unpackWordValues(
    queryResult,
    ({ hanja, script, english, priority, source, glosses }) =>
      new Word(
        hanja,
        script,
        english,
        undefined,
        priority,
        source,
        glosses,
        "kr"
      ),
    (source) => sourceRankIn(WORD_LIST_SOURCES, source)
  );

export const unpackJapaneseWordsFromQuery = (queryResult: QueryResponse) =>
  unpackWordValues(
    queryResult,
    ({ hanja, script, english, priority, source, glosses }) =>
      new Word(
        hanja,
        script,
        english,
        script,
        priority,
        source,
        glosses,
        "jp"
      ),
    (source) => sourceRankIn(JAPANESE_WORD_LIST_SOURCES, source)
  );

export const unpackChineseWordsFromQuery = (queryResult: QueryResponse) =>
  unpackWordValues(
    queryResult,
    ({ hanja, script, english, priority, source, glosses }) =>
      new Word(
        hanja,
        script,
        english,
        script,
        priority,
        source,
        glosses,
        "cn"
      ),
    (source) => sourceRankIn(CHINESE_WORD_LIST_SOURCES, source)
  );

export const unpackVietnameseWordsFromQuery = (queryResult: QueryResponse) =>
  unpackWordValues(
    queryResult,
    ({ hanja, script, english, priority, source, glosses }) =>
      new Word(
        hanja,
        script,
        english,
        script,
        priority,
        source,
        glosses,
        "vn"
      ),
    (source) => sourceRankIn(VIETNAMESE_WORD_LIST_SOURCES, source)
  );

export class Deck {
  constructor(readonly name: string) {}
}

/**
 * The review modes the app supports. Each mode keeps its own schedule for
 * the same card in the reviews table (see src/assets/schemas/reviews.sql).
 * - "forward": Aa->글 — English shown, Hanja revealed via the full card.
 * - "backward": 글->Aa — the original study mode.
 * - "characters": 漢字 — per-character Hanja buttons.
 * - "practice": 練習 — handwriting / text-input practice.
 */
export type StudyMode = "forward" | "backward" | "characters" | "practice";

export const DEFAULT_STUDY_MODE: StudyMode = "backward";

export const STUDY_MODES: ReadonlyArray<StudyMode> = [
  "forward",
  "backward",
  "characters",
  "practice",
];

export interface CardReviewStateEntry {
  readonly word: Word;
  cardReviewState: FSRSCard;
}

export interface DeckReviewManifest {
  reviewState: Array<CardReviewStateEntry>;
}

export interface ReviewDump {
  hanja: Array<string>;
  hangul: Array<string>;
  mode: Array<string>;
  state: Array<number>;
  step: Array<number | null>;
  stability: Array<number | null>;
  difficulty: Array<number | null>;
  due: Array<string>;
  lastReviewed: Array<string | null>;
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

export interface SettingsDump {
  key: Array<string>;
  value: Array<string>;
  updatedAt: Array<string | null>;
}

export interface UserDataDump {
  reviews: ReviewDump;
  tags: TagsDump;
  extra_words: ExtraWordsDump;
  // Optional: dumps written before the iCloud sync feature have no
  // settings section. Importers must tolerate both shapes.
  settings?: SettingsDump;
}

export const validateReviewDump = (obj: any): ReviewDump => {
  // Dumps written before per-mode review stores have no `mode` field.
  // Treat them as all-backward rather than rejecting them.
  if (obj["mode"] === undefined) {
    const count = obj["hanja"].length;
    obj = { ...obj, mode: new Array(count).fill(DEFAULT_STUDY_MODE) };
  }
  const fields = [
    "hanja",
    "hangul",
    "mode",
    "state",
    "step",
    "stability",
    "difficulty",
    "due",
    "lastReviewed",
  ];
  for (const field of fields) {
    if (obj[field] === undefined) {
      throw new Error(`Field ${field} does not exist on blob.`);
    }
  }
  // Every array must describe the same set of review rows.
  const prevailingLength: number = obj[fields[0]].length;
  for (const field of fields) {
    const thisLength: number = obj[field].length;
    if (thisLength != prevailingLength) {
      throw new Error(
        `Field ${field} is of length ${thisLength}, not ${prevailingLength}.`
      );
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
  // The settings section is new with the iCloud sync feature; older dumps
  // simply lack it. When present, validate it leniently (same columnar
  // shape rules as the other sections) so corrupt data is caught here
  // rather than deep inside the import.
  const settings = obj["settings"];
  if (settings !== undefined) {
    const fields = ["key", "value", "updatedAt"];
    for (const field of fields) {
      if (settings[field] === undefined) {
        throw new Error(`Field settings.${field} does not exist on blob.`);
      }
    }
    const prevailingLength: number = settings[fields[0]].length;
    for (const field of fields) {
      const thisLength: number = settings[field].length;
      if (thisLength != prevailingLength) {
        throw new Error(
          `Field settings.${field} is of length ${thisLength}, not ${prevailingLength}.`
        );
      }
    }
  }
  const res = obj as UserDataDump;
  return res;
};

export async function getWord(hanjahangul: string): Promise<Word | undefined> {
  const query = `SELECT hanja, hangul, english, source
    FROM word_list
    WHERE hanja || hangul = '${hanjahangul}' OR hanja IS NULL AND hangul = '${hanjahangul}'
    ORDER BY ${WORD_LIST_SOURCE_RANK_SQL};`;
  const queryResult = await cachedSeedQuery(query);
  const results = unpackWordsFromQuery(queryResult);
  return results[0];
}

/**
 * Example sentences (용례) for a Korean headword, from the
 * `korean_example_sentences` table seeded with 한국어기초사전 data. Returns
 * up to three sentences ordered by rank; an empty array when the word has no
 * examples. The lookup key is the headword's hangul (the dictionary's
 * lemma form), not the word's hanjaHangul key.
 */
export async function getExampleSentences(
  hangul: string
): Promise<Array<string>> {
  const query = `SELECT sentence
    FROM korean_example_sentences
    WHERE hangul = '${hangul}'
    ORDER BY rank;`;
  const queryResult = await cachedSeedQuery(query);
  if (queryResult.error !== undefined || queryResult.values === undefined) {
    return [];
  }
  return queryResult.values.map((row) => row[0]);
}

/**
 * Example sentences for a Japanese word, from the `japanese_example_sentences`
 * table seeded with OpenJLPT data. Returns up to three sentences ordered by
 * rank; an empty array when the word has no examples. The lookup key is the
 * word's `hanjaHangul`: the kanji surface + kana reading, or the kana reading
 * alone for native-only words (whose `hanja` is NULL in the seed).
 */
export async function getJapaneseExampleSentences(
  hanjaHangul: string
): Promise<Array<string>> {
  const query = `SELECT sentence
    FROM japanese_example_sentences
    WHERE (hanja || reading = '${hanjaHangul}'
       OR (hanja IS NULL AND reading = '${hanjaHangul}'))
    ORDER BY rank;`;
  const queryResult = await cachedSeedQuery(query);
  if (queryResult.error !== undefined || queryResult.values === undefined) {
    return [];
  }
  return queryResult.values.map((row) => row[0]);
}

/**
 * Example sentences for a Chinese word, from the `chinese_example_sentences`
 * table seeded with Wiktionary + Tatoeba data. Returns up to three sentences
 * ordered by rank; an empty array when the word has no examples. The lookup
 * key is the word's `hanjaHangul`: the headword + pinyin reading.
 */
export async function getChineseExampleSentences(
  hanjaHangul: string
): Promise<Array<string>> {
  const query = `SELECT sentence
    FROM chinese_example_sentences
    WHERE hanja || reading = '${hanjaHangul}'
    ORDER BY rank;`;
  const queryResult = await cachedSeedQuery(query);
  if (queryResult.error !== undefined || queryResult.values === undefined) {
    return [];
  }
  return queryResult.values.map((row) => row[0]);
}

/**
 * Example sentences for a Vietnamese word, from the
 * `vietnamese_example_sentences` table seeded with Wiktionary + Tatoeba
 * data. Returns up to three sentences ordered by rank; an empty array when
 * the word has no examples. The lookup key is the word's `hanjaHangul`: the
 * Hán-Việt hanja + reading.
 */
export async function getVietnameseExampleSentences(
  hanjaHangul: string
): Promise<Array<string>> {
  const query = `SELECT sentence
    FROM vietnamese_example_sentences
    WHERE hanja || reading = '${hanjaHangul}'
    ORDER BY rank;`;
  const queryResult = await cachedSeedQuery(query);
  if (queryResult.error !== undefined || queryResult.values === undefined) {
    return [];
  }
  return queryResult.values.map((row) => row[0]);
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
  const query = `SELECT hanja, reading, english, priority, source
    FROM japanese_word_list
    WHERE hanja || reading = '${hanjaHangul}' OR hanja IS NULL AND reading = '${hanjaHangul}'
    ORDER BY ${JAPANESE_WORD_LIST_SOURCE_RANK_SQL};`;
  const queryResult = await cachedSeedQuery(query);
  const results = unpackJapaneseWordsFromQuery(queryResult);
  return results[0];
}

/**
 * Single-word lookup for Chinese vocabulary, mirroring `getJapaneseWord`.
 * Chinese words live in `chinese_word_list` keyed on (hanja, reading); each
 * entry is stored twice (traditional and simplified heads share the pinyin
 * and merged gloss), so either script finds the word. The lookup key is the
 * word's `hanjaHangul` (hanja + pinyin, or the pinyin alone for non-CJK
 * heads like "110").
 */
export async function getChineseWord(
  hanjaHangul: string
): Promise<Word | undefined> {
  const query = `SELECT hanja, reading, english, priority, source
    FROM chinese_word_list
    WHERE hanja || reading = '${hanjaHangul}' OR hanja IS NULL AND reading = '${hanjaHangul}'
    ORDER BY ${CHINESE_WORD_LIST_SOURCE_RANK_SQL};`;
  const queryResult = await cachedSeedQuery(query);
  const results = unpackChineseWordsFromQuery(queryResult);
  return results[0];
}

/**
 * Single-word lookup for Vietnamese vocabulary, mirroring `getChineseWord`.
 * Vietnamese words live in `vietnamese_word_list` keyed on (hanja, reading);
 * each entry is stored once per headword with its Hán-Việt reading, so the
 * lookup key is the word's `hanjaHangul` (hanja + reading).
 */
export async function getVietnameseWord(
  hanjaHangul: string
): Promise<Word | undefined> {
  const query = `SELECT hanja, reading, english, priority, source
    FROM vietnamese_word_list
    WHERE hanja || reading = '${hanjaHangul}' OR hanja IS NULL AND reading = '${hanjaHangul}'
    ORDER BY ${VIETNAMESE_WORD_LIST_SOURCE_RANK_SQL};`;
  const queryResult = await cachedSeedQuery(query);
  const results = unpackVietnameseWordsFromQuery(queryResult);
  return results[0];
}

/**
 * Word lookup that searches every dictionary. Card keys (hanja + reading)
 * are unambiguous — Korean hangul, Japanese kana, and Chinese pinyin occupy
 * disjoint character ranges, so a key can only ever exist in one dictionary
 * — meaning a miss in one is a safe fallthrough to the next. Used by the
 * card flows, which must handle decks mixing Korean, Japanese, and Chinese
 * words.
 */
export async function getWordInAnyLanguage(
  hanjaHangul: string
): Promise<Word | undefined> {
  const korean = await getWord(hanjaHangul);
  if (korean !== undefined) {
    return korean;
  }
  const japanese = await getJapaneseWord(hanjaHangul);
  if (japanese !== undefined) {
    return japanese;
  }
  const chinese = await getChineseWord(hanjaHangul);
  if (chinese !== undefined) {
    return chinese;
  }
  return getVietnameseWord(hanjaHangul);
}

/**
 * Full per-character reading row from `hanja_readings`, used by the word
 * dictionary view to show every column (Korean hangul, Japanese on/kun,
 * Chinese Mandarin, Vietnamese, English definition) without hiding anything.
 */
export interface HanjaReadingInfo {
  readonly koreanHangul: string | null;
  readonly japaneseOn: string | null;
  readonly japaneseKun: string | null;
  readonly chineseMandarin: string | null;
  readonly vietnamese: string | null;
  readonly definition: string | null;
}

export async function getHanjaReadingInfo(
  hanja: string
): Promise<HanjaReadingInfo | undefined> {
  assertCharacter(hanja);
  const codepoint =
    "U+" + hanja.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0");
  const query = `SELECT korean_hangul, japanese_on, japanese_kun, chinese_mandarin, vietnamese, definition FROM hanja_readings WHERE codepoint = '${codepoint}'`;
  const result = await cachedSeedQuery(query);
  if (result.values.length === 0) {
    return undefined;
  }
  const [
    koreanHangul,
    japaneseOn,
    japaneseKun,
    chineseMandarin,
    vietnamese,
    definition,
  ] = result.values[0];
  return {
    koreanHangul: koreanHangul ?? null,
    japaneseOn: japaneseOn ?? null,
    japaneseKun: japaneseKun ?? null,
    chineseMandarin: chineseMandarin ?? null,
    vietnamese: vietnamese ?? null,
    definition: definition ?? null,
  };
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
  WHERE hanja LIKE '%${hanja}%' AND hangul != '${hangulWord}'
  ORDER BY ${WORD_LIST_SOURCE_RANK_SQL}, length(hangul) LIMIT 10;`;
  const hanjaQueryResult = await cachedSeedQuery(hanjaQuery);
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
  SELECT hanja, reading, english, priority, source
    FROM japanese_word_list
  WHERE hanja LIKE '%${hanja}%' AND reading != '${reading}'
  ORDER BY ${JAPANESE_WORD_LIST_SOURCE_RANK_SQL}, priority DESC, length(reading) LIMIT 30;`;
  const queryResult = await cachedSeedQuery(query);
  return unpackJapaneseWordsFromQuery(queryResult);
}

/**
 * Builds the SQL `LIKE` conditions that match a kanji character across
 * script variants: the character itself plus its shinjitai/traditional
 * counterpart (e.g. 國 also matches 国). Pure, so it is exported for tests.
 */
export function getKanjiVariantLikeClauses(hanja: string): string {
  const variants = new Set<string>([hanja]);
  variants.add(mapKanjiVariants(hanja));
  return Array.from(variants)
    .map((variant) => `hanja LIKE '%${variant}%'`)
    .join(" OR ");
}

/**
 * Japanese words sharing a kanji character, with cross-script variant
 * expansion. Korean hanja are stored in traditional form (e.g. 韓國) while
 * Japanese vocabulary uses shinjitai (e.g. 韓国), so a plain `LIKE` on one
 * form silently misses the other. This expands the search through
 * `mapKanjiVariants` so a traditional character also reaches shinjitai rows
 * (and vice versa). It is the cross-language sibling lookup used by the card
 * view and the Korean word view; unlike `getJapaneseSiblings` it takes no
 * reading to exclude, because the Korean card word never appears in
 * `japanese_word_list`.
 */
export async function getJapaneseSiblingsForCharacter(
  hanja: string
): Promise<Array<Word>> {
  assertCharacter(hanja);
  const query = `
  SELECT hanja, reading, english, priority, source
    FROM japanese_word_list
   WHERE ${getKanjiVariantLikeClauses(hanja)}
   ORDER BY ${JAPANESE_WORD_LIST_SOURCE_RANK_SQL}, priority DESC, length(reading) LIMIT 30;`;
  const queryResult = await cachedSeedQuery(query);
  return unpackJapaneseWordsFromQuery(queryResult);
}

/**
 * Korean counterpart of `getJapaneseSiblingsForCharacter`: words in
 * `word_list` that contain the given kanji character, with the same
 * cross-script variant expansion (a Japanese shinjitai query such as 国
 * also reaches traditional hanja rows such as 韓國). Used by the Japanese
 * word view so Korean siblings appear alongside Japanese ones. No reading
 * is excluded, because Japanese words never appear in `word_list`.
 */
export async function getKoreanSiblingsForCharacter(
  hanja: string
): Promise<Array<Word>> {
  assertCharacter(hanja);
  const query = `
  SELECT DISTINCT hanja, hangul
    FROM word_list
   WHERE ${getKanjiVariantLikeClauses(hanja)}
   ORDER BY ${WORD_LIST_SOURCE_RANK_SQL}, length(hangul) LIMIT 10;`;
  const queryResult = await cachedSeedQuery(query);
  const siblings: Array<Word> = [];
  for (const rec of queryResult.values) {
    const word = await getWord(`${rec[0]}${rec[1]}`);
    if (word) {
      siblings.push(word);
    }
  }
  return siblings;
}

/**
 * Chinese counterpart of `getJapaneseSiblings`: words in
 * `chinese_word_list` that contain the given character, ordered by source
 * and length. No priority clause: CC-CEDICT carries no frequency data, so
 * every row's priority is NULL. Returns an empty list for non-CJK heads
 * (hanja === null).
 */
export async function getChineseSiblings(
  hanja: string | null,
  reading: string
): Promise<Array<Word>> {
  if (hanja == null) {
    return [];
  }
  assertCharacter(hanja);
  const query = `
  SELECT hanja, reading, english, priority, source
    FROM chinese_word_list
  WHERE hanja LIKE '%${hanja}%' AND reading != '${reading}'
  ORDER BY ${CHINESE_WORD_LIST_SOURCE_RANK_SQL}, length(reading) LIMIT 30;`;
  const queryResult = await cachedSeedQuery(query);
  return unpackChineseWordsFromQuery(queryResult);
}

/**
 * Words sharing a character in `chinese_word_list`, with the same
 * cross-script variant expansion as the Japanese/Korean sibling lookups: a
 * Korean or Japanese query written in the other script (e.g. shinjitai 国)
 * still reaches Chinese rows stored under either script, because each entry
 * is stored twice (traditional and simplified heads). Used by the Korean and
 * Japanese word views so Chinese siblings appear alongside theirs.
 */
export async function getChineseSiblingsForCharacter(
  hanja: string
): Promise<Array<Word>> {
  assertCharacter(hanja);
  const query = `
  SELECT hanja, reading, english, priority, source
    FROM chinese_word_list
   WHERE ${getKanjiVariantLikeClauses(hanja)}
   ORDER BY ${CHINESE_WORD_LIST_SOURCE_RANK_SQL}, length(reading) LIMIT 30;`;
  const queryResult = await cachedSeedQuery(query);
  return unpackChineseWordsFromQuery(queryResult);
}

/**
 * Words sharing a character in `vietnamese_word_list`, mirroring
 * `getChineseSiblings`. No priority clause: the seed carries no frequency
 * data, so every row's priority is NULL.
 */
export async function getVietnameseSiblings(
  hanja: string | null,
  reading: string
): Promise<Array<Word>> {
  if (hanja == null) {
    return [];
  }
  assertCharacter(hanja);
  const query = `
  SELECT hanja, reading, english, priority, source
    FROM vietnamese_word_list
  WHERE hanja LIKE '%${hanja}%' AND reading != '${reading}'
  ORDER BY ${VIETNAMESE_WORD_LIST_SOURCE_RANK_SQL}, length(reading) LIMIT 30;`;
  const queryResult = await cachedSeedQuery(query);
  return unpackVietnameseWordsFromQuery(queryResult);
}

/**
 * Words sharing a character in `vietnamese_word_list`, with the same
 * cross-script variant expansion as the other sibling lookups: a query in one
 * script still reaches rows stored under the other. Used by the Korean,
 * Japanese, and Chinese word views so Vietnamese siblings appear alongside
 * theirs.
 */
export async function getVietnameseSiblingsForCharacter(
  hanja: string
): Promise<Array<Word>> {
  assertCharacter(hanja);
  const query = `
  SELECT hanja, reading, english, priority, source
    FROM vietnamese_word_list
   WHERE ${getKanjiVariantLikeClauses(hanja)}
   ORDER BY ${VIETNAMESE_WORD_LIST_SOURCE_RANK_SQL}, length(reading) LIMIT 30;`;
  const queryResult = await cachedSeedQuery(query);
  return unpackVietnameseWordsFromQuery(queryResult);
}

/**
 * The best cognate for one exact hanja form in one target dictionary: the
 * word written with the same hanja, converted to the target script
 * (shinjitai ↔ traditional). Matching is on the exact hanja string (after
 * variant conversion), not on the reading — hangul, kana, and pinyin readings
 * are not comparable, but the hanja is shared. Returns undefined when the
 * dictionary holds no word with that exact hanja.
 */
async function findCognateIn(
  lang: WordLanguage,
  hanja: string
): Promise<Word | undefined> {
  if (lang === "kr") {
    const query = `
    SELECT hanja, hangul, english, source
      FROM word_list
     WHERE hanja = '${hanja}'
     ORDER BY ${WORD_LIST_SOURCE_RANK_SQL}, length(hangul) LIMIT 1;`;
    const queryResult = await cachedSeedQuery(query);
    return unpackWordsFromQuery(queryResult)[0];
  }
  if (lang === "jp") {
    const query = `
    SELECT hanja, reading, english, priority, source
      FROM japanese_word_list
     WHERE hanja = '${hanja}'
     ORDER BY ${JAPANESE_WORD_LIST_SOURCE_RANK_SQL}, priority DESC, length(reading) LIMIT 1;`;
    const queryResult = await cachedSeedQuery(query);
    return unpackJapaneseWordsFromQuery(queryResult)[0];
  }
  if (lang === "cn") {
    const query = `
    SELECT hanja, reading, english, priority, source
      FROM chinese_word_list
     WHERE hanja = '${hanja}'
     ORDER BY ${CHINESE_WORD_LIST_SOURCE_RANK_SQL}, length(reading) LIMIT 1;`;
    const queryResult = await cachedSeedQuery(query);
    return unpackChineseWordsFromQuery(queryResult)[0];
  }
  const query = `
  SELECT hanja, reading, english, priority, source
    FROM vietnamese_word_list
   WHERE hanja = '${hanja}'
   ORDER BY ${VIETNAMESE_WORD_LIST_SOURCE_RANK_SQL}, length(reading) LIMIT 1;`;
  const queryResult = await cachedSeedQuery(query);
  return unpackVietnameseWordsFromQuery(queryResult)[0];
}

/**
 * The cognates of a word in EVERY other language's dictionary: the words
 * written with the same hanja, converted to each other script (shinjitai ↔
 * traditional). Korean 한국 is stored with traditional hanja 韓國, whose
 * variant form 韓国 is the Japanese word かんこく "Korea"; the lookup runs in
 * reverse for Japanese words, and both Korean and Japanese are searched for a
 * Chinese head (stored in either script, so the head itself and its variant
 * form are both tried). Matching is on the exact hanja string (after variant
 * conversion), not on the reading. Returns one cognate per other language
 * that has a word with that exact hanja, in a stable language order.
 */
export async function getCrossLanguageCognates(
  lang: WordLanguage,
  hanja: string
): Promise<Array<Word>> {
  const variantHanja = mapKanjiVariants(hanja);
  // Chinese heads are stored in either traditional or simplified form; try
  // both the head itself and its script-variant form in each dictionary.
  const candidates =
    variantHanja === hanja ? [hanja] : [hanja, variantHanja];
  const otherLangs: Array<WordLanguage> =
    lang === "kr"
      ? ["jp", "cn", "vn"]
      : lang === "jp"
        ? ["kr", "cn", "vn"]
        : lang === "cn"
          ? ["kr", "jp", "vn"]
          : ["kr", "jp", "cn"];
  const cognates: Array<Word> = [];
  for (const other of otherLangs) {
    for (const candidate of candidates) {
      const cognate = await findCognateIn(other, candidate);
      if (cognate !== undefined) {
        cognates.push(cognate);
        break;
      }
    }
  }
  return cognates;
}

export async function searchForCardWithHanja(
  searchQuery: string
): Promise<Array<Word>> {
  const query = `
  SELECT hanja, hangul, english, source
    FROM word_list
  WHERE hanja LIKE '%${searchQuery}%'
  ORDER BY ${WORD_LIST_SOURCE_RANK_SQL};`;
  const results = await queryDictionary(query);
  return unpackWordsFromQuery(results);
}

export async function searchForCardWithHangul(
  searchQuery: string
): Promise<Array<Word>> {
  const query = `
  SELECT hanja, hangul, english, source
  FROM word_list 
  WHERE hangul LIKE '%${searchQuery}%'
  ORDER BY ${WORD_LIST_SOURCE_RANK_SQL};`;
  const results = await queryDictionary(query);
  return unpackWordsFromQuery(results);
}

export async function searchForCardWithEnglish(
  searchQuery: string
): Promise<Array<Word>> {
  const query = `
  SELECT hanja, hangul, english, source
  FROM word_list 
  WHERE english LIKE '%${searchQuery}%'
  ORDER BY ${WORD_LIST_SOURCE_RANK_SQL};`;
  const results = await queryDictionary(query);
  return unpackWordsFromQuery(results);
}

export async function searchJapaneseWordWithHanja(
  searchQuery: string
): Promise<Array<Word>> {
  const query = `
  SELECT hanja, reading, english, priority, source
  FROM japanese_word_list
  WHERE hanja LIKE '%${searchQuery}%'
  ORDER BY ${JAPANESE_WORD_LIST_SOURCE_RANK_SQL};`;
  const results = await queryDictionary(query);
  return unpackJapaneseWordsFromQuery(results);
}

export async function searchJapaneseWordWithReading(
  searchQuery: string
): Promise<Array<Word>> {
  const query = `
  SELECT hanja, reading, english, priority, source
  FROM japanese_word_list
  WHERE reading LIKE '%${searchQuery}%'
  ORDER BY ${JAPANESE_WORD_LIST_SOURCE_RANK_SQL};`;
  const results = await queryDictionary(query);
  return unpackJapaneseWordsFromQuery(results);
}

export async function searchJapaneseWordWithEnglish(
  searchQuery: string
): Promise<Array<Word>> {
  const query = `
  SELECT hanja, reading, english, priority, source
  FROM japanese_word_list
  WHERE english LIKE '%${searchQuery}%'
  ORDER BY ${JAPANESE_WORD_LIST_SOURCE_RANK_SQL};`;
  const results = await queryDictionary(query);
  return unpackJapaneseWordsFromQuery(results);
}

export async function searchChineseWordWithHanja(
  searchQuery: string
): Promise<Array<Word>> {
  const query = `
  SELECT hanja, reading, english, priority, source
  FROM chinese_word_list
  WHERE hanja LIKE '%${searchQuery}%'
  ORDER BY ${CHINESE_WORD_LIST_SOURCE_RANK_SQL};`;
  const results = await queryDictionary(query);
  return unpackChineseWordsFromQuery(results);
}

export async function searchChineseWordWithReading(
  searchQuery: string
): Promise<Array<Word>> {
  const query = `
  SELECT hanja, reading, english, priority, source
  FROM chinese_word_list
  WHERE reading LIKE '%${searchQuery}%'
  ORDER BY ${CHINESE_WORD_LIST_SOURCE_RANK_SQL};`;
  const results = await queryDictionary(query);
  return unpackChineseWordsFromQuery(results);
}

export async function searchChineseWordWithEnglish(
  searchQuery: string
): Promise<Array<Word>> {
  const query = `
  SELECT hanja, reading, english, priority, source
  FROM chinese_word_list
  WHERE english LIKE '%${searchQuery}%'
  ORDER BY ${CHINESE_WORD_LIST_SOURCE_RANK_SQL};`;
  const results = await queryDictionary(query);
  return unpackChineseWordsFromQuery(results);
}

export async function searchVietnameseWordWithHanja(
  searchQuery: string
): Promise<Array<Word>> {
  const query = `
  SELECT hanja, reading, english, priority, source
  FROM vietnamese_word_list
  WHERE hanja LIKE '%${searchQuery}%'
  ORDER BY ${VIETNAMESE_WORD_LIST_SOURCE_RANK_SQL};`;
  const results = await queryDictionary(query);
  return unpackVietnameseWordsFromQuery(results);
}

export async function searchVietnameseWordWithReading(
  searchQuery: string
): Promise<Array<Word>> {
  const query = `
  SELECT hanja, reading, english, priority, source
  FROM vietnamese_word_list
  WHERE reading LIKE '%${searchQuery}%'
  ORDER BY ${VIETNAMESE_WORD_LIST_SOURCE_RANK_SQL};`;
  const results = await queryDictionary(query);
  return unpackVietnameseWordsFromQuery(results);
}

export async function searchVietnameseWordWithEnglish(
  searchQuery: string
): Promise<Array<Word>> {
  const query = `
  SELECT hanja, reading, english, priority, source
  FROM vietnamese_word_list
  WHERE english LIKE '%${searchQuery}%'
  ORDER BY ${VIETNAMESE_WORD_LIST_SOURCE_RANK_SQL};`;
  const results = await queryDictionary(query);
  return unpackVietnameseWordsFromQuery(results);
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
  // No exact-match short-circuit here: a query like "언어" exactly matches
  // the hangul-only kengdic entry, but the hanja-bearing rows (言語, 언어)
  // must still show up. The LIKE searches below find exact matches too, and
  // wordRelevanceSort puts them first.
  //
  // Only the languages enabled in Settings are searched; the setting read
  // falls back to the defaults (Korean only) when the settings table is not
  // there yet.
  const enabledLanguages = await getEnabledLanguages();
  const languagePriority = await getLanguagePriority();
  let words: Array<Word> = [];
  // Always search with the raw query so Hangul and English lookups keep working.
  if (enabledLanguages.includes("kr")) {
    words = words.concat(await searchForCardWithHanja(searchQuery));
    words = words.concat(await searchForCardWithHangul(searchQuery));
    words = words.concat(await searchForCardWithEnglish(searchQuery));
  }
  // Japanese words match on kanji (hanja column) and kana (reading column);
  // hangul queries simply never match Japanese rows, which have no hangul.
  if (enabledLanguages.includes("jp")) {
    words = words.concat(await searchJapaneseWordWithHanja(searchQuery));
    words = words.concat(await searchJapaneseWordWithReading(searchQuery));
    words = words.concat(await searchJapaneseWordWithEnglish(searchQuery));
  }
  // Chinese words match on their headword (hanja column, traditional or
  // simplified) and pinyin (reading column).
  if (enabledLanguages.includes("cn")) {
    words = words.concat(await searchChineseWordWithHanja(searchQuery));
    words = words.concat(await searchChineseWordWithReading(searchQuery));
    words = words.concat(await searchChineseWordWithEnglish(searchQuery));
  }
  // Vietnamese words match on their hanja headword and Hán-Việt reading.
  if (enabledLanguages.includes("vn")) {
    words = words.concat(await searchVietnameseWordWithHanja(searchQuery));
    words = words.concat(await searchVietnameseWordWithReading(searchQuery));
    words = words.concat(await searchVietnameseWordWithEnglish(searchQuery));
  }
  const mappedQuery = mapKanjiVariants(searchQuery);
  if (mappedQuery !== searchQuery) {
    // Additionally search using the variant-mapped query so that e.g. a
    // traditional-form query (韓國) also reaches shinjitai rows (韓国).
    if (enabledLanguages.includes("kr")) {
      words = words.concat(await searchForCardWithHanja(mappedQuery));
      words = words.concat(await searchForCardWithHangul(mappedQuery));
      words = words.concat(await searchForCardWithEnglish(mappedQuery));
    }
    if (enabledLanguages.includes("jp")) {
      words = words.concat(await searchJapaneseWordWithHanja(mappedQuery));
      words = words.concat(await searchJapaneseWordWithReading(mappedQuery));
      words = words.concat(await searchJapaneseWordWithEnglish(mappedQuery));
    }
    if (enabledLanguages.includes("cn")) {
      words = words.concat(await searchChineseWordWithHanja(mappedQuery));
      words = words.concat(await searchChineseWordWithReading(mappedQuery));
      words = words.concat(await searchChineseWordWithEnglish(mappedQuery));
    }
    if (enabledLanguages.includes("vn")) {
      words = words.concat(await searchVietnameseWordWithHanja(mappedQuery));
      words = words
        .concat(await searchVietnameseWordWithReading(mappedQuery));
      words = words.concat(await searchVietnameseWordWithEnglish(mappedQuery));
    }
  }
  if (containsHangul(searchQuery)) {
    // Hangul queries never match Japanese or Chinese rows directly (they
    // store kana/pinyin, not hangul), so resolve the whole word to its
    // Hanja via word_list and search the other dictionaries with the Hanja
    // and its script variant: 한국 → 韓國 → 韓国 / 韩国.
    const hanjaCandidates = await expandHangulToHanja(searchQuery);
    const alreadySearched = new Set<string>();
    for (const hanja of hanjaCandidates) {
      for (const variant of [hanja, mapKanjiVariants(hanja)]) {
        if (variant !== searchQuery && !alreadySearched.has(variant)) {
          alreadySearched.add(variant);
          if (enabledLanguages.includes("jp")) {
            words = words.concat(await searchJapaneseWordWithHanja(variant));
          }
          if (enabledLanguages.includes("cn")) {
            words = words.concat(await searchChineseWordWithHanja(variant));
          }
          if (enabledLanguages.includes("vn")) {
            words = words.concat(await searchVietnameseWordWithHanja(variant));
          }
        }
      }
    }
  }
  // The language priority from Settings is the primary ordering: words from
  // higher-priority languages come first. Within a language, the existing
  // relevance rules decide (curated sources, exact matches, commonness).
  const priorityRank = (word: Word): number => {
    const rank = languagePriority.indexOf(word.lang);
    return rank === -1 ? languagePriority.length : rank;
  };
  words.sort(
    (a, b) => priorityRank(a) - priorityRank(b) || wordRelevanceSort(a, b)
  );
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

/** The deck every fresh database starts with; also the fallback default. */
export const DEFAULT_DECK_NAME = "cards";

/**
 * The deck the word-view deck button adds cards to. Persisted in the
 * settings table; it is the last deck a card was added to via the deck
 * menu, or DEFAULT_DECK_NAME until the user picks one.
 */
export async function getDefaultDeckName(): Promise<string> {
  const res = await queryDictionary(
    "SELECT value FROM settings WHERE key = 'default_deck';"
  );
  if (res.error !== undefined) {
    throw new Error(res.error);
  }
  const row = res.values?.[0];
  return typeof row?.[0] === "string" && row[0].length > 0
    ? row[0]
    : DEFAULT_DECK_NAME;
}

export async function setDefaultDeckName(name: string): Promise<void> {
  const res = await queryDictionary(
    `INSERT INTO settings(key, value, updated_at) VALUES ('default_deck', '${name}', '${formatSqlDateTime(new Date())}')
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at;`
  );
  if (res.error !== undefined) {
    throw new Error(res.error);
  }
}

/**
 * Whether the study page opens with the scratch pad (stylus drawing
 * surface) visible. Persisted in the settings table so the drawing mode
 * survives review sessions and page loads. Defaults to false.
 */
export async function getScratchpadOpen(): Promise<boolean> {
  const res = await queryDictionary(
    "SELECT value FROM settings WHERE key = 'scratchpad_open';"
  );
  if (res.error !== undefined) {
    throw new Error(res.error);
  }
  const row = res.values?.[0];
  return typeof row?.[0] === "string" ? row[0] === "true" : false;
}

export async function setScratchpadOpen(open: boolean): Promise<void> {
  const res = await queryDictionary(
    `INSERT INTO settings(key, value, updated_at) VALUES ('scratchpad_open', '${open ? "true" : "false"}', '${formatSqlDateTime(new Date())}')
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at;`
  );
  if (res.error !== undefined) {
    throw new Error(res.error);
  }
}

/**
 * Whether practice mode uses a text input instead of the scratch pad
 * (stylus drawing surface). Persisted in the settings table so the
 * choice survives review sessions and page loads. Defaults to false
 * (handwriting).
 */
export async function getPracticeTextInput(): Promise<boolean> {
  const res = await queryDictionary(
    "SELECT value FROM settings WHERE key = 'practice_text_input';"
  );
  if (res.error !== undefined) {
    throw new Error(res.error);
  }
  const row = res.values?.[0];
  return typeof row?.[0] === "string" ? row[0] === "true" : false;
}

export async function setPracticeTextInput(on: boolean): Promise<void> {
  const res = await queryDictionary(
    `INSERT INTO settings(key, value, updated_at) VALUES ('practice_text_input', '${on ? "true" : "false"}', '${formatSqlDateTime(new Date())}')
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at;`
  );
  if (res.error !== undefined) {
    throw new Error(res.error);
  }
}

/**
 * The FSRS default-retention knob, exposed on the settings page. The
 * scheduler's other parameters (weights, learning steps, fuzz) stay at
 * their reference defaults; retention is the one value users legitimately
 * tune. Persisted in the settings table; defaults to 0.9, the same value
 * FSRS ships by default.
 */
export const DEFAULT_DESIRED_RETENTION = 0.9;

export async function getDesiredRetention(): Promise<number> {
  const res = await queryDictionary(
    "SELECT value FROM settings WHERE key = 'desired_retention';"
  );
  if (res.error !== undefined) {
    throw new Error(res.error);
  }
  const row = res.values?.[0];
  const parsed = typeof row?.[0] === "string" ? Number(row[0]) : NaN;
  // Guard against a corrupt or out-of-range stored value: FSRS requires
  // retention in (0, 1).
  return Number.isFinite(parsed) && parsed > 0 && parsed < 1
    ? parsed
    : DEFAULT_DESIRED_RETENTION;
}

export async function setDesiredRetention(retention: number): Promise<void> {
  const res = await queryDictionary(
    `INSERT INTO settings(key, value, updated_at) VALUES ('desired_retention', '${retention}', '${formatSqlDateTime(new Date())}')
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at;`
  );
  if (res.error !== undefined) {
    throw new Error(res.error);
  }
}

/** Every language the app supports, in canonical order. */
export const SUPPORTED_LANGUAGES: ReadonlyArray<WordLanguage> = [
  "kr",
  "jp",
  "cn",
  "vn",
];

/** Enabled languages on a fresh install: Korean only. */
export const DEFAULT_ENABLED_LANGUAGES: ReadonlyArray<WordLanguage> = ["kr"];

/** Default search ordering: Korean, Japanese, Chinese, Vietnamese. */
export const DEFAULT_LANGUAGE_PRIORITY: ReadonlyArray<WordLanguage> = [
  "kr",
  "jp",
  "cn",
  "vn",
];

/**
 * Parses a stored language setting (a JSON array like ["kr","jp"]) into a
 * list of known languages, falling back to `fallback` when the value is
 * missing, corrupt, or empty. Duplicates are removed, keeping the first
 * occurrence. When `requireKorean` is set, Korean is prepended if absent:
 * the core dictionary can never be disabled.
 */
const parseLanguageSetting = (
  raw: string | undefined,
  fallback: ReadonlyArray<WordLanguage>,
  requireKorean: boolean
): Array<WordLanguage> => {
  let parsed: Array<WordLanguage> = [];
  if (raw !== undefined) {
    try {
      const value = JSON.parse(raw);
      if (Array.isArray(value)) {
        parsed = value.filter(
          (lang): lang is WordLanguage =>
            lang === "kr" || lang === "jp" || lang === "cn" || lang === "vn"
        );
      }
    } catch {
      // Corrupt value: fall through to the fallback.
    }
  }
  const languages: Array<WordLanguage> = [];
  for (const lang of parsed.length > 0 ? parsed : fallback) {
    if (!languages.includes(lang)) {
      languages.push(lang);
    }
  }
  if (requireKorean && !languages.includes("kr")) {
    languages.unshift("kr");
  }
  return languages;
};

/**
 * Reads a language setting from the settings table. Returns the fallback
 * when the table or key is missing — a fresh database has no settings table
 * until initialization creates it — so callers never have to handle the
 * "not configured yet" case.
 */
const readLanguageSetting = async (
  key: string,
  fallback: ReadonlyArray<WordLanguage>,
  requireKorean: boolean
): Promise<Array<WordLanguage>> => {
  const res = await queryDictionary(
    `SELECT value FROM settings WHERE key = '${key}';`
  );
  if (res.error !== undefined) {
    return [...fallback];
  }
  const row = res.values?.[0];
  return parseLanguageSetting(
    typeof row?.[0] === "string" ? row[0] : undefined,
    fallback,
    requireKorean
  );
};

/**
 * The languages whose words are seeded and appear in search results.
 * Defaults to Korean only; Korean can never be disabled. Persisted in the
 * settings table as a JSON array under `enabled_languages`.
 */
export async function getEnabledLanguages(): Promise<Array<WordLanguage>> {
  return readLanguageSetting(
    "enabled_languages",
    DEFAULT_ENABLED_LANGUAGES,
    true
  );
}

/**
 * Persists the enabled languages, seeding the word lists of any language
 * that was just enabled. A fresh install only seeds Korean, so enabling
 * Japanese or Chinese for the first time must seed it here (loadTable's
 * probe makes the seeding idempotent for languages that were already
 * seeded and then disabled).
 */
export async function setEnabledLanguages(
  languages: ReadonlyArray<WordLanguage>
): Promise<void> {
  const previous = await getEnabledLanguages();
  // Seed before writing the setting so a failed seed leaves the setting
  // untouched and the user can simply retry.
  if (languages.includes("jp") && !previous.includes("jp")) {
    await seedJapaneseWordList();
    await seedJapaneseExampleSentences();
  }
  if (languages.includes("cn") && !previous.includes("cn")) {
    await seedChineseWordList();
    await seedChineseExampleSentences();
  }
  if (languages.includes("vn") && !previous.includes("vn")) {
    await seedVietnameseWordList();
    await seedVietnameseExampleSentences();
  }
  const value = JSON.stringify([...languages]);
  const res = await queryDictionary(
    `INSERT INTO settings(key, value, updated_at) VALUES ('enabled_languages', '${value}', '${formatSqlDateTime(new Date())}')
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at;`
  );
  if (res.error !== undefined) {
    throw new Error(res.error);
  }
}

/**
 * The language ordering used to rank search results: words from
 * higher-priority languages come first, and within a language the existing
 * relevance rules decide. Defaults to Korean, Japanese, Chinese,
 * Vietnamese. Persisted in the settings table as a JSON array under
 * `language_priority`.
 */
export async function getLanguagePriority(): Promise<Array<WordLanguage>> {
  const stored = await readLanguageSetting(
    "language_priority",
    DEFAULT_LANGUAGE_PRIORITY,
    false
  );
  // Databases written before a language was added may not list it. Append
  // any missing supported languages so they stay rankable in Settings
  // instead of silently vanishing from the priority list.
  for (const lang of SUPPORTED_LANGUAGES) {
    if (!stored.includes(lang)) {
      stored.push(lang);
    }
  }
  return stored;
}

export async function setLanguagePriority(
  languages: ReadonlyArray<WordLanguage>
): Promise<void> {
  const value = JSON.stringify([...languages]);
  const res = await queryDictionary(
    `INSERT INTO settings(key, value, updated_at) VALUES ('language_priority', '${value}', '${formatSqlDateTime(new Date())}')
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at;`
  );
  if (res.error !== undefined) {
    throw new Error(res.error);
  }
}

/**
 * Whether iCloud sync of user data is enabled. Only meaningful inside the
 * iOS app (the toggle is hidden on the web); persisted in the settings
 * table so the choice survives restarts, and synced like other settings.
 * Defaults to false: the user opts in explicitly.
 */
export async function getSyncEnabled(): Promise<boolean> {
  const res = await queryDictionary(
    "SELECT value FROM settings WHERE key = 'sync_enabled';"
  );
  if (res.error !== undefined) {
    throw new Error(res.error);
  }
  const row = res.values?.[0];
  return typeof row?.[0] === "string" ? row[0] === "true" : false;
}

export async function setSyncEnabled(enabled: boolean): Promise<void> {
  const res = await queryDictionary(
    `INSERT INTO settings(key, value, updated_at) VALUES ('sync_enabled', '${enabled ? "true" : "false"}', '${formatSqlDateTime(new Date())}')
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at;`
  );
  if (res.error !== undefined) {
    throw new Error(res.error);
  }
}

/** True when the card (hanja + hangul) already lives in at least one deck. */
export async function isCardInAnyDeck(
  hanja: string | null,
  hangul: string
): Promise<boolean> {
  const query = `SELECT COUNT(*) FROM tags WHERE hanja = ${buildHanjaString(
    hanja
  )} AND hangul = '${hangul}';`;
  const res = await queryDictionary(query);
  if (res.error !== undefined) {
    throw new Error(res.error);
  }
  const count = res.values?.[0]?.[0];
  return typeof count === "number" && count > 0;
}

/**
 * Builds an FSRSCard from a reviews-table row. A missing row (LEFT JOIN
 * produced nulls) means the card is brand-new: due immediately, no memory
 * model yet.
 */
const cardFromReviewRow = (elem: Array<any>): FSRSCard => {
  if (elem[2] === null || elem[2] === undefined) {
    return newCard();
  }
  return new FSRSCard(
    elem[2] as State,
    elem[3] ?? null,
    elem[4] ?? null,
    elem[5] ?? null,
    parseSqlDateTime(elem[6]),
    elem[7] === null || elem[7] === undefined
      ? null
      : parseSqlDateTime(elem[7])
  );
};

export async function getCardsForDeck(
  deckName: string,
  mode: StudyMode = DEFAULT_STUDY_MODE
): Promise<DeckReviewManifest> {
  const query = `SELECT tags.hanja as hanja, 
    tags.hangul AS hangul, 
    reviews.state as state,
    reviews.step as step,
    reviews.stability as stability,
    reviews.difficulty as difficulty,
    reviews.due as due,
    reviews.last_reviewed as last_reviewed
  FROM tags 
  LEFT JOIN reviews
    ON tags.hanja = reviews.hanja 
      AND tags.hangul = reviews.hangul 
      AND reviews.mode = '${mode}'
  WHERE tags.name = '${deckName}';`;
  const res = await queryDictionary(query);
  // A failed query (e.g. a reviews table predating the mode column) used to
  // look exactly like an empty deck; surface it instead.
  if (res.error !== undefined) {
    throw new Error(res.error);
  }
  let states: Array<CardReviewStateEntry> = [];
  for (const elem of res.values) {
    let hanjaHangul = `${elem[0]}${elem[1]}`;
    // Words without kanji are stored under the 'NULL' sentinel (current
    // schema) or a real NULL (databases predating the NOT NULL migration).
    if (elem[0] === "NULL" || elem[0] === null) {
      hanjaHangul = elem[1];
    }
    const word = await getWordInAnyLanguage(hanjaHangul);
    if (word === undefined || word === null) {
      continue;
    }
    states.push({
      word: word,
      cardReviewState: cardFromReviewRow(elem),
    });
  }
  return {
    reviewState: states,
  };
}

export async function getReviewBatch(
  deckName: string,
  mode: StudyMode = DEFAULT_STUDY_MODE
): Promise<DeckReviewManifest> {
  const query = `
  SELECT tags.hanja as hanja, 
    tags.hangul as hangul, 
    reviews.state as state,
    reviews.step as step,
    reviews.stability as stability,
    reviews.difficulty as difficulty,
    reviews.due as due,
    reviews.last_reviewed as last_reviewed
  FROM tags
  LEFT OUTER JOIN reviews ON
    tags.hanja = reviews.hanja AND
    tags.hangul = reviews.hangul AND
    reviews.mode = '${mode}'
  WHERE tags.name = '${deckName}'
    AND (reviews.due IS NULL OR reviews.due <= datetime('now'));
  `;
  const res = await queryDictionary(query);
  // As in getCardsForDeck: a SQL failure must not masquerade as "no cards
  // are due", which would read as "you have finished all reviews".
  if (res.error !== undefined) {
    throw new Error(res.error);
  }
  let states: Array<CardReviewStateEntry> = [];
  for (const elem of res.values) {
    let hanjaHangul = `${elem[0]}${elem[1]}`;
    // Words without kanji are stored under the 'NULL' sentinel (current
    // schema) or a real NULL (databases predating the NOT NULL migration).
    if (elem[0] === "NULL" || elem[0] === null) {
      hanjaHangul = elem[1];
    }
    const word = await getWordInAnyLanguage(hanjaHangul);
    if (word === undefined) {
      throw new Error("Cound not fetch word.");
    }
    states.push({
      word: word,
      cardReviewState: cardFromReviewRow(elem),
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
  card: FSRSCard,
  mode: StudyMode = DEFAULT_STUDY_MODE
): Promise<void> {
  const query = `INSERT INTO reviews(hanja, hangul, mode, state, step, stability, difficulty, due, last_reviewed) VALUES
(${buildHanjaString(
    hanja
  )}, '${hangul}', '${mode}', ${card.state}, ${card.step === null ? "NULL" : card.step}, ${
    card.stability === null ? "NULL" : card.stability
  }, ${card.difficulty === null ? "NULL" : card.difficulty}, '${formatSqlDateTime(
    card.due
  )}', ${
    card.lastReview === null
      ? "NULL"
      : `'${formatSqlDateTime(card.lastReview)}'`
  })
  ON CONFLICT(hanja, hangul, mode) DO UPDATE SET
      state = excluded.state,
      step = excluded.step,
      stability = excluded.stability,
      difficulty = excluded.difficulty,
      due = excluded.due,
      last_reviewed = excluded.last_reviewed;`;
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
    (hanja, hangul, english, word_type, source)
    VALUES
    (${hanjaString}, '${hangul}', '${english}', 'custom', 'custom') ON CONFLICT DO NOTHING;`;
  const res = await queryDictionary(query);
  if (res.error !== undefined) {
    throw new Error(res.error);
  }
  // The new row lives in word_list, which the seed-query cache reads.
  invalidateSeedQueryCache();
}

export async function addCardToDeck(
  deckName: string,
  hanja: string | null,
  hangul: string
): Promise<void> {
  // `hanja` goes in as the 'NULL' sentinel when the word has no kanji (the
  // column is NOT NULL, so a bare SQL NULL would be rejected); see
  // buildHanjaString. Japanese words with NULL kanji take the same path.
  const query = `INSERT INTO tags 
    (hanja, hangul, name)
    VALUES
    (${buildHanjaString(
      hanja
    )}, '${hangul}', '${deckName}') ON CONFLICT DO NOTHING;`;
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
  // Match the stored hanja column: the 'NULL' sentinel on current databases,
  // or a real NULL on databases predating the NOT NULL migration.
  const hanjaMatch =
    hanja === null
      ? "(hanja IS NULL OR hanja = 'NULL')"
      : `hanja = '${hanja}'`;
  const query = `DELETE FROM tags 
    WHERE ${hanjaMatch} AND hangul = '${hangul}' AND name = '${deckName}';`;
  const res = await queryDictionary(query);
  if (res.error !== undefined) {
    throw new Error(res.error);
  }
}

export async function dumpUserData(): Promise<UserDataDump> {
  let query = `SELECT hanja, hangul, mode, state, step, stability, difficulty, due, last_reviewed FROM reviews;`;
  let res = await queryDictionary(query);
  if (res.error !== undefined) {
    throw new Error(res.error);
  }
  const dump: UserDataDump = {
    reviews: {
      hanja: [],
      hangul: [],
      mode: [],
      state: [],
      step: [],
      stability: [],
      difficulty: [],
      due: [],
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
    dump.reviews.mode.push(elem[2]);
    dump.reviews.state.push(elem[3]);
    dump.reviews.step.push(elem[4]);
    dump.reviews.stability.push(elem[5]);
    dump.reviews.difficulty.push(elem[6]);
    dump.reviews.due.push(elem[7]);
    dump.reviews.lastReviewed.push(elem[8]);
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
  // The settings section feeds iCloud sync. practice_text_input is the
  // review-mode choice and is deliberately excluded from the dump: it is
  // exempt from sync entirely (see UserDataSync).
  query = `SELECT key, value, updated_at FROM settings WHERE key <> 'practice_text_input';`;
  res = await queryDictionary(query);
  if (res.error !== undefined) {
    throw new Error(res.error);
  }
  dump.settings = { key: [], value: [], updatedAt: [] };
  for (const elem of res.values) {
    dump.settings.key.push(elem[0]);
    dump.settings.value.push(elem[1]);
    dump.settings.updatedAt.push(elem[2] ?? null);
  }
  return dump;
}

export async function importUserDataDump(dump: UserDataDump): Promise<void> {
  // Escape single quotes so values containing them (deck names, English
  // glosses, setting values) cannot break the transaction: a doubled
  // quote stores back as one.
  const sqlEscape = (value: string): string => value.replace(/'/g, "''");
  let i = 0;
  let query = "BEGIN;\n";
  if (dump.extra_words.english.length > 0) {
    // Custom words always carry source 'custom' (see addWord), so the dump
    // format needs no source field; re-importing writes the same value.
    query +=
      "INSERT INTO word_list(hanja, hangul, english, word_type, source) VALUES\n";
    while (i < dump.extra_words.hanja.length) {
      query += `(${buildHanjaString(
        dump.extra_words.hanja[i]
      )}, '${dump.extra_words.hangul[i]}', '${sqlEscape(
        dump.extra_words.english[i]
      )}', 'custom', 'custom')`;
      if (i + 1 < dump.extra_words.hanja.length) {
        query += ",\n";
      } else {
        query += "\n";
      }
      i++;
    }
    query += `
  ON CONFLICT(source, hanja, hangul, english) DO NOTHING;
    `;
  }

  // Reset the counter: the reviews list is independent of extra_words.
  i = 0;
  const sqlValue = (value: number | string | null): string =>
    value === null
      ? "NULL"
      : typeof value === "number"
        ? `${value}`
        : `'${sqlEscape(value)}'`;
  // Guarded: an empty reviews list would otherwise emit
  // `INSERT ... VALUES` with no rows and fail the whole transaction.
  if (dump.reviews.hanja.length > 0) {
    query +=
      "INSERT INTO reviews(hanja, hangul, mode, state, step, stability, difficulty, due, last_reviewed) VALUES\n";
    while (i < dump.reviews.hanja.length) {
      query += `(${buildHanjaString(dump.reviews.hanja[i])}, '${
        dump.reviews.hangul[i]
      }', '${dump.reviews.mode[i]}', ${dump.reviews.state[i]}, ${sqlValue(
        dump.reviews.step[i]
      )}, ${sqlValue(dump.reviews.stability[i])}, ${sqlValue(
        dump.reviews.difficulty[i]
      )}, '${dump.reviews.due[i]}', ${sqlValue(
        dump.reviews.lastReviewed[i]
      )})`;
      if (i + 1 < dump.reviews.hanja.length) {
        query += ",\n";
      } else {
        query += "\n";
      }
      i++;
    }
    query += `
  ON CONFLICT(hanja, hangul, mode) DO UPDATE SET
    state=excluded.state,
    step=excluded.step,
    stability=excluded.stability,
    difficulty=excluded.difficulty,
    due=excluded.due,
    last_reviewed=excluded.last_reviewed;
    `;
  }
  i = 0;
  query += "DELETE FROM tags;\n";
  // Same empty-list guard as reviews: with no rows the DELETE above
  // stands alone and simply clears the table (the dump is authoritative).
  if (dump.tags.hanja.length > 0) {
    query += "INSERT INTO tags(hanja, hangul, name) VALUES\n";
    while (i < dump.tags.hanja.length) {
      query += `(${buildHanjaString(dump.tags.hanja[i])}, '${
        dump.tags.hangul[i]
      }', '${sqlEscape(dump.tags.name[i])}')`;
      if (i + 1 < dump.tags.hanja.length) {
        query += `,
        `;
      } else {
        query += ";\n";
      }
      i++;
    }
  }
  // Settings: upsert with updated_at so the per-key merge timestamps
  // survive the round trip. Keys absent from the dump keep their local
  // values — the merge function has already resolved the conflicts, so
  // this write is unconditional last-writer-wins per key.
  if (dump.settings !== undefined) {
    for (let j = 0; j < dump.settings.key.length; j++) {
      const updatedAt = dump.settings.updatedAt[j];
      query += `INSERT INTO settings(key, value, updated_at) VALUES ('${sqlEscape(
        dump.settings.key[j]
      )}', '${sqlEscape(dump.settings.value[j])}', ${
        updatedAt === null || updatedAt === undefined
          ? "NULL"
          : `'${sqlEscape(updatedAt)}'`
      })
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at;
      `;
    }
  }
  query += "COMMIT;\n";
  const res = await queryDictionary(query);
  if (res.error !== undefined) {
    throw new Error(res.error);
  }
  // The import can add custom words to word_list, which the seed-query
  // cache reads.
  invalidateSeedQueryCache();
}
