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
 * The raw SQL files are imported with `?raw` via a glob so the seeds are
 * bundled exactly as committed; the import map is keyed by source name.
 */

const wordListSeedModules = import.meta.glob("../assets/sources/*/word_list.sql", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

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
 * All Korean word_list seeds in priority order, ready to hand to
 * `loadTable` for seeding. Each seed carries its source name so callers
 * can attribute rows to the dictionary they came from.
 */
export interface WordListSeed {
  readonly source: string;
  readonly sql: string;
}

export const getWordListSeeds = (): Array<WordListSeed> =>
  WORD_LIST_SOURCES.map((source) => {
    const path = `../assets/sources/${source}/word_list.sql`;
    const sql = wordListSeedModules[path];
    if (sql === undefined) {
      throw new Error(`Missing word_list seed for source: ${source}`);
    }
    return { source, sql };
  });