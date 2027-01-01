/**
 * Vietnamese vietnamese_word_list seed sources. All of them are loaded into
 * the same `vietnamese_word_list` table at once; the table's `source` column
 * records which dictionary a row came from, and queries order the results by
 * source priority (see CardDataProvider.ts).
 *
 * Priority (most curated first):
 *   tudien    — tudien TrungViet, the full Chinese-Vietnamese dictionary
 *               (hanja headwords, Hán-Việt readings; English glosses joined
 *               from CC-CEDICT where available)
 *
 * The raw SQL files are referenced with `?raw` via a glob, but the glob is
 * lazy: each seed is split into its own chunk and only downloaded when a
 * table actually needs seeding (see getVietnameseWordListSeedSql). The
 * import map is keyed by source name.
 */

const vietnameseWordListSeedModules = import.meta.glob(
  "../assets/sources/*/vietnamese_word_list.sql",
  {
    query: "?raw",
    import: "default",
  }
) as Record<string, () => Promise<string>>;

/**
 * Source names in priority order (most curated first).
 */
export const VIETNAMESE_WORD_LIST_SOURCES: ReadonlyArray<string> = [
  "tudien",
];

/**
 * CASE expression fragment mapping the `source` column to a sort rank in
 * priority order, so an ORDER BY on it sorts tudien rows first. Sources
 * outside the list sort last.
 */
export const VIETNAMESE_WORD_LIST_SOURCE_RANK_SQL = `CASE source
  ${VIETNAMESE_WORD_LIST_SOURCES.map(
    (source, rank) => `WHEN '${source}' THEN ${rank}`
  ).join("\n  ")}
  ELSE 999 END`;

/**
 * Loads the vietnamese_word_list seed for a single source. The seed lives
 * in its own lazily-imported chunk, so the SQL is only downloaded when this
 * is called — repeat loads of an already-seeded database never fetch it.
 */
export const getVietnameseWordListSeedSql = async (
  source: string
): Promise<string> => {
  const path = `../assets/sources/${source}/vietnamese_word_list.sql`;
  const load = vietnameseWordListSeedModules[path];
  if (load === undefined) {
    throw new Error(
      `Missing vietnamese_word_list seed for source: ${source}`
    );
  }
  return load();
};

/**
 * All Vietnamese vietnamese_word_list seeds in priority order, ready to
 * hand to `loadTable` for seeding. Each seed carries its source name so
 * callers can attribute rows to the dictionary they came from. Fetches
 * every seed chunk; prefer getVietnameseWordListSeedSql for on-demand
 * loading.
 */
export interface VietnameseWordListSeed {
  readonly source: string;
  readonly sql: string;
}

export const getVietnameseWordListSeeds = async (): Promise<
  Array<VietnameseWordListSeed>
> =>
  Promise.all(
    VIETNAMESE_WORD_LIST_SOURCES.map(async (source) => ({
      source,
      sql: await getVietnameseWordListSeedSql(source),
    }))
  );