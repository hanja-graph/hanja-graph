/**
 * Selects which word-list dataset seeds the app's `word_list` table.
 *
 * Two datasets are available:
 *  - `kengdic`: the original Kengdic word list.
 *  - `krdict`: the 한국어기초사전 (National Institute of Korean Language)
 *    word list, which carries hanja + hangul + English glosses and is the
 *    default because its hanja/hangul pairings are more accurate.
 *
 * The selection is persisted in localStorage so it survives reloads. Because
 * the seed SQL is large, only the selected dataset is loaded (via a lazy
 * `import.meta.glob`), so the other one is never bundled into the app.
 */

export type WordListSource = "krdict" | "kengdic";

const STORAGE_KEY = "hanja-graph:word-list-source";

const DEFAULT_SOURCE: WordListSource = "krdict";

const isWordListSource = (value: unknown): value is WordListSource =>
  value === "krdict" || value === "kengdic";

export const getWordListSource = (): WordListSource => {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (isWordListSource(stored)) {
      return stored;
    }
  } catch {
    // localStorage can be unavailable (private mode, tests); fall back.
  }
  return DEFAULT_SOURCE;
};

export const setWordListSource = (source: WordListSource): void => {
  try {
    localStorage.setItem(STORAGE_KEY, source);
  } catch {
    // Persistence failures are non-fatal; the default still applies.
  }
};

/**
 * Lazily load the raw SQL seed for the given source.
 *
 * The glob is compiled by Vite at build time; only the module for the source
 * that is actually requested is fetched at runtime. The pattern is limited to
 * the selectable sources (not `*`) so that other word_list.sql files — e.g.
 * the always-seeded bravender list, which is imported statically elsewhere —
 * are not pulled into the lazy bundle.
 */
const seedModules = import.meta.glob<string>(
  "../assets/sources/{kengdic,krdict}/word_list.sql",
  {
    query: "?raw",
    import: "default",
  }
);

export const loadWordListSeed = async (
  source: WordListSource
): Promise<string> => {
  const suffix = `/${source}/word_list.sql`;
  const key = Object.keys(seedModules).find((k) => k.endsWith(suffix));
  if (key === undefined) {
    throw new Error(
      `No word_list seed is registered for source "${source}".`
    );
  }
  const loader = seedModules[key];
  return loader();
};