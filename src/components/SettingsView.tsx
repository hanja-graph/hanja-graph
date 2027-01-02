import { useEffect, useState } from "react";
import {
  DEFAULT_DESIRED_RETENTION,
  SUPPORTED_LANGUAGES,
  WordLanguage,
  getDesiredRetention,
  getEnabledLanguages,
  setDesiredRetention,
  setEnabledLanguages,
  getLanguagePriority,
  setLanguagePriority,
  getSyncEnabled,
  setSyncEnabled,
} from "../data/CardDataProvider";
import { isNativeBridgeAvailable } from "../db/SwiftQueryProvider";
import { runUserDataSync } from "../data/UserDataSync";
import About from "./AboutView";

/** Human-readable names for the language checkboxes and priority list. */
const LANGUAGE_NAMES: Record<WordLanguage, string> = {
  kr: "Korean (한국어)",
  jp: "Japanese (日本語)",
  cn: "Chinese (中文)",
  vn: "Vietnamese (Tiếng Việt)",
};

/**
 * The settings page: which languages are enabled (and therefore seeded and
 * searched) and the language priority used to order search results. The
 * About content sits at the bottom, replacing the old standalone ℹ️ nav
 * link.
 */
export default function SettingsView() {
  // null until the settings have been read from the database.
  const [enabledLanguages, setEnabled] = useState<
    Array<WordLanguage> | null
  >(null);
  const [languagePriority, setPriority] = useState<
    Array<WordLanguage> | null
  >(null);
  // Set while a save is in flight; enabling a language for the first time
  // seeds its whole word list, which can take a few seconds.
  const [busyMessage, setBusyMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The FSRS desired-retention knob (null until loaded).
  const [retention, setRetention] = useState<number | null>(null);
  // iCloud sync toggle; only loaded (and only shown) inside the iOS app.
  const [syncEnabled, setSync] = useState<boolean | null>(null);

  useEffect(() => {
    Promise.all([
      getEnabledLanguages(),
      getLanguagePriority(),
      getDesiredRetention(),
      isNativeBridgeAvailable() ? getSyncEnabled() : Promise.resolve(null),
    ]).then(([enabled, priority, retention, sync]) => {
      setEnabled(enabled);
      setPriority(priority);
      setRetention(retention);
      setSync(sync);
    });
  }, []);

  const changeRetention = async (value: number) => {
    setRetention(value);
    setError(null);
    try {
      await setDesiredRetention(value);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const toggleLanguage = async (lang: WordLanguage, checked: boolean) => {
    if (enabledLanguages === null || languagePriority === null) {
      return;
    }
    if (lang === "kr") {
      // Korean is the core dictionary; it can never be disabled.
      return;
    }
    const next = checked
      ? [...enabledLanguages, lang]
      : enabledLanguages.filter((l) => l !== lang);
    setBusyMessage(
      checked
        ? `Seeding ${LANGUAGE_NAMES[lang]} words… this only happens once.`
        : "Saving…"
    );
    setError(null);
    try {
      // Seeds the word list before persisting the setting, so a failed
      // seed leaves the setting (and the checkbox) untouched.
      await setEnabledLanguages(next);
      setEnabled(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyMessage(null);
    }
  };

  const changeSync = async (checked: boolean) => {
    setSync(checked);
    setError(null);
    try {
      await setSyncEnabled(checked);
      if (checked) {
        // Push/pull straight away so enabling sync does not wait for the
        // next background trip.
        runUserDataSync();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const moveLanguage = async (index: number, delta: number) => {
    if (languagePriority === null) {
      return;
    }
    const target = index + delta;
    if (target < 0 || target >= languagePriority.length) {
      return;
    }
    const next = [...languagePriority];
    [next[index], next[target]] = [next[target], next[index]];
    setPriority(next);
    setError(null);
    try {
      await setLanguagePriority(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  if (
    enabledLanguages === null ||
    languagePriority === null ||
    retention === null
  ) {
    return <div>Loading settings…</div>;
  }

  return (
    <div>
      <h2>Settings</h2>
      <h3>Languages</h3>
      <p>
        Choose which languages to include. Disabling a language hides its
        words from search; its data is kept, and re-enabling shows them again
        without re-seeding. Enabling a language for the first time seeds its
        word list.
      </p>
      <ul className="settings-language-list">
        {SUPPORTED_LANGUAGES.map((lang) => (
          <li key={lang}>
            <label>
              <input
                type="checkbox"
                checked={enabledLanguages.includes(lang)}
                disabled={lang === "kr" || busyMessage !== null}
                onChange={(e) => toggleLanguage(lang, e.target.checked)}
              />{" "}
              {LANGUAGE_NAMES[lang]}
              {lang === "kr" ? " (always on)" : ""}
            </label>
          </li>
        ))}
      </ul>
      <h3>Search priority</h3>
      <p>
        Words from higher-priority languages come first in search results.
        Within a language, the usual relevance rules decide.
      </p>
      <ol className="settings-priority-list">
        {languagePriority.map((lang, index) => (
          <li
            key={lang}
            className={
              enabledLanguages.includes(lang)
                ? undefined
                : "settings-priority-disabled"
            }
          >
            <span>{LANGUAGE_NAMES[lang]}</span>
            <span className="settings-priority-buttons">
              <button
                type="button"
                title="Move up"
                aria-label={`Move ${LANGUAGE_NAMES[lang]} up`}
                disabled={index === 0 || busyMessage !== null}
                onClick={() => moveLanguage(index, -1)}
              >
                ▲
              </button>
              <button
                type="button"
                title="Move down"
                aria-label={`Move ${LANGUAGE_NAMES[lang]} down`}
                disabled={
                  index === languagePriority.length - 1 || busyMessage !== null
                }
                onClick={() => moveLanguage(index, 1)}
              >
                ▼
              </button>
            </span>
          </li>
        ))}
      </ol>
      <h3>Spaced repetition</h3>
      <p>
        Cards are scheduled with the FSRS algorithm. Desired retention is how
        confident you want to be that you will still remember a card when it
        becomes due: lower values show each card less often (and forget more
        of them), higher values show cards more often. The default of{" "}
        {DEFAULT_DESIRED_RETENTION} is the value FSRS ships with.
      </p>
      <p>
        <label htmlFor="desired-retention">
          Desired retention: {(retention * 100).toFixed(0)}%
        </label>
        <br />
        <input
          id="desired-retention"
          type="range"
          min={0.7}
          max={0.97}
          step={0.01}
          value={retention}
          onChange={(e) => changeRetention(Number(e.target.value))}
        />
      </p>
      {syncEnabled !== null && (
        <>
          <h3>iCloud sync</h3>
          <p>
            Keep reviews, decks and settings in sync across your devices
            through iCloud. The card database itself is never uploaded — each
            device rebuilds it from the bundled dictionaries and syncs only
            your own data.
          </p>
          <p>
            <label>
              <input
                type="checkbox"
                checked={syncEnabled}
                disabled={busyMessage !== null}
                onChange={(e) => changeSync(e.target.checked)}
              />{" "}
              Sync with iCloud
            </label>
          </p>
        </>
      )}
      {busyMessage !== null && <p className="settings-status">{busyMessage}</p>}
      {error !== null && <p className="settings-error">{error}</p>}
      <hr />
      <About />
    </div>
  );
}