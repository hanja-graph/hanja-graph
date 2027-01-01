/**
 * Korean word_list seed sources. All of them are loaded into the same
 * `word_list` table at once; the table's `source` column records which
 * dictionary a row came from, and queries order the results by source
 * priority (see CardDataProvider.ts).
 *
 * Priority (most curated first):
 *   krdict      — curated Korean dictionary (CC BY-SA 2.0 KR)
 *   kengdic     — Korean-English dictionary, includes native-word rows
 *   bravender   — Bravender's kanji→word list
 *   wiktionary  — Wiktionary-derived glosses (multiple per word)
 *
 * The raw SQL files are referenced with `?raw` via a glob, but the glob is
 * lazy: each seed is split into its own chunk and only downloaded when a
 * table actually needs seeding (see getWordListSeedSql). The import map is
 * keyed by source name.
 */

const wordListSeedModules = import.meta.glob("../assets/sources/*/word_list.sql", {
  query: "?raw",
  import: "default",
}) as Record<string, () => Promise<string>>;

/**
 * Source names in priority order (most curated first). Derived from the
 * committed seed files, minus any future sources that should sort last.
 */
export const WORD_LIST_SOURCES: ReadonlyArray<string> = [
  "krdict",
  "kengdic",
  "bravender",
  "wiktionary",
];

/**
 * CASE expression fragment mapping the `source` column to a sort rank in
 * priority order, so an ORDER BY on it sorts krdict rows first. Sources
 * outside the list sort last.
 */
export const WORD_LIST_SOURCE_RANK_SQL = `CASE source
  ${WORD_LIST_SOURCES.map(
    (source, rank) => `WHEN '${source}' THEN ${rank}`
  ).join("\n  ")}
  ELSE 999 END`;

/**
 * Loads the word_list seed for a single source. The seed lives in its own
 * lazily-imported chunk, so the SQL is only downloaded when this is called
 * — repeat loads of an already-seeded database never fetch it.
 */
export const getWordListSeedSql = async (source: string): Promise<string> => {
  const path = `../assets/sources/${source}/word_list.sql`;
  const load = wordListSeedModules[path];
  if (load === undefined) {
    throw new Error(`Missing word_list seed for source: ${source}`);
  }
  return load();
};

/**
 * All Korean word_list seeds in priority order, ready to hand to
 * `loadTable` for seeding. Each seed carries its source name so callers
 * can attribute rows to the dictionary they came from. Fetches every seed
 * chunk; prefer getWordListSeedSql for on-demand loading.
 */
export interface WordListSeed {
  readonly source: string;
  readonly sql: string;
}

export const getWordListSeeds = async (): Promise<Array<WordListSeed>> =>
  Promise.all(
    WORD_LIST_SOURCES.map(async (source) => ({
      source,
      sql: await getWordListSeedSql(source),
    }))
  );