/**
 * Japanese japanese_word_list seed sources. All of them are loaded into the
 * same `japanese_word_list` table at once; the table's `source` column
 * records which dictionary a row came from, and queries order the results by
 * source priority (see CardDataProvider.ts).
 *
 * Priority (most curated first):
 *   jmdict    — the full JMdict dictionary (large, with frequency markers)
 *   openjlpt  — a curated JLPT word list
 *
 * The compressed seed files are referenced with `?url` via a glob, but the
 * glob is lazy: each seed is fetched as its own asset only when a table
 * actually needs seeding (see getJapaneseWordListSeedSql). The import map
 * is keyed by source name.
 */

import { fetchGzipSeed } from "./seedAssets.js";

const japaneseWordListSeedModules = import.meta.glob(
  "../assets/sources/*/japanese_word_list.sql.gz",
  {
    query: "?url",
    import: "default",
  }
) as Record<string, () => Promise<string>>;

/**
 * Source names in priority order (most curated first).
 */
export const JAPANESE_WORD_LIST_SOURCES: ReadonlyArray<string> = [
  "jmdict",
  "openjlpt",
];

/**
 * CASE expression fragment mapping the `source` column to a sort rank in
 * priority order, so an ORDER BY on it sorts jmdict rows first. Sources
 * outside the list sort last.
 */
export const JAPANESE_WORD_LIST_SOURCE_RANK_SQL = `CASE source
  ${JAPANESE_WORD_LIST_SOURCES.map(
    (source, rank) => `WHEN '${source}' THEN ${rank}`
  ).join("\n  ")}
  ELSE 999 END`;

/**
 * Loads the japanese_word_list seed for a single source. The seed is fetched
 * as its own compressed asset, so the SQL is only downloaded when this is
 * called — repeat loads of an already-seeded database never fetch it.
 */
export const getJapaneseWordListSeedSql = async (
  source: string
): Promise<string> => {
  const path = `../assets/sources/${source}/japanese_word_list.sql.gz`;
  const load = japaneseWordListSeedModules[path];
  if (load === undefined) {
    throw new Error(`Missing japanese_word_list seed for source: ${source}`);
  }
  return fetchGzipSeed(await load());
};

/**
 * All Japanese japanese_word_list seeds in priority order, ready to hand to
 * `loadTable` for seeding. Each seed carries its source name so callers
 * can attribute rows to the dictionary they came from. Fetches every seed
 * chunk; prefer getJapaneseWordListSeedSql for on-demand loading.
 */
export interface JapaneseWordListSeed {
  readonly source: string;
  readonly sql: string;
}

export const getJapaneseWordListSeeds = async (): Promise<
  Array<JapaneseWordListSeed>
> =>
  Promise.all(
    JAPANESE_WORD_LIST_SOURCES.map(async (source) => ({
      source,
      sql: await getJapaneseWordListSeedSql(source),
    }))
  );