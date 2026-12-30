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
 * The raw SQL files are imported with `?raw` via a glob so the seeds are
 * bundled exactly as committed; the import map is keyed by source name.
 */

const japaneseWordListSeedModules = import.meta.glob(
  "../assets/sources/*/japanese_word_list.sql",
  {
    query: "?raw",
    import: "default",
    eager: true,
  }
) as Record<string, string>;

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
 * All Japanese japanese_word_list seeds in priority order, ready to hand to
 * `loadTable` for seeding. Each seed carries its source name so callers
 * can attribute rows to the dictionary they came from.
 */
export interface JapaneseWordListSeed {
  readonly source: string;
  readonly sql: string;
}

export const getJapaneseWordListSeeds = (): Array<JapaneseWordListSeed> =>
  JAPANESE_WORD_LIST_SOURCES.map((source) => {
    const path = `../assets/sources/${source}/japanese_word_list.sql`;
    const sql = japaneseWordListSeedModules[path];
    if (sql === undefined) {
      throw new Error(`Missing japanese_word_list seed for source: ${source}`);
    }
    return { source, sql };
  });