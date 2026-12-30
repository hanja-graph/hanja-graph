/**
 * Selects which Japanese word-list dataset seeds the app's
 * `japanese_word_list` table.
 *
 * Two datasets are available:
 *  - `openjlpt`: the OpenJLPT vocabulary list (JLPT N5–N1, ~7.8k words),
 *    the default because it is compact and curated per JLPT level.
 *  - `jmdict`: the full JMdict/EDRDG dictionary (~335k words), a
 *    comprehensive optional source. Each row also carries a `priority`
 *    commonness score so search results rank common words first.
 *
 * The selection is persisted in localStorage so it survives reloads. Because
 * the seed SQL is large, only the selected dataset is loaded (via a lazy
 * `import.meta.glob`), so the other one is never bundled into the app.
 */

export type JapaneseWordListSource = "openjlpt" | "jmdict";

const STORAGE_KEY = "hanja-graph:japanese-word-list-source";

const DEFAULT_SOURCE: JapaneseWordListSource = "openjlpt";

const isJapaneseWordListSource = (
  value: unknown
): value is JapaneseWordListSource =>
  value === "openjlpt" || value === "jmdict";

export const getJapaneseWordListSource = (): JapaneseWordListSource => {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (isJapaneseWordListSource(stored)) {
      return stored;
    }
  } catch {
    // localStorage can be unavailable (private mode, tests); fall back.
  }
  return DEFAULT_SOURCE;
};

export const setJapaneseWordListSource = (
  source: JapaneseWordListSource
): void => {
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
 * that is actually requested is fetched at runtime.
 */
const seedModules = import.meta.glob<string>(
  "../assets/sources/{openjlpt,jmdict}/japanese_word_list.sql",
  {
    query: "?raw",
    import: "default",
  }
);

export const loadJapaneseWordListSeed = async (
  source: JapaneseWordListSource
): Promise<string> => {
  const suffix = `/${source}/japanese_word_list.sql`;
  const key = Object.keys(seedModules).find((k) => k.endsWith(suffix));
  if (key === undefined) {
    throw new Error(
      `No japanese_word_list seed is registered for source "${source}".`
    );
  }
  const loader = seedModules[key];
  return loader();
};