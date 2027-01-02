// iCloud sync of user data (reviews, tags, custom words, settings).
//
// The sync artifact is the same columnar dump the web export/import uses
// (hanja-reviews.json), so a web user can export/import the same file. The
// merge is last-writer-wins per key, with a commutative tiebreak, so every
// device that syncs the same pair of dumps computes the identical merge —
// that is what makes the conditional cloud write safe to retry.
//
// The engine runs only inside the iOS app (the native bridge provides the
// cloud file); on the web every entry point is a no-op.

import type {
  UserDataDump,
  ReviewDump,
  TagsDump,
  ExtraWordsDump,
  SettingsDump,
} from "./CardDataProvider";
import {
  dumpUserData,
  importUserDataDump,
  validateUserDataDump,
  getSyncEnabled,
} from "./CardDataProvider";
import { isNativeBridgeAvailable, cloudRead, cloudWrite } from "../db/SwiftQueryProvider";

declare global {
  interface Window {
    /** Installed by App.tsx; the native side calls it when the app
     *  backgrounds so a sync can run inside the background task window. */
    __hanjaTriggerSync?: () => void;
  }
}

/** The empty dump every section is present but has no rows. Used when the
 *  cloud file does not exist yet and as the merge identity. */
export const emptyUserDataDump = (): UserDataDump => ({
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
  tags: { hanja: [], hangul: [], name: [] },
  extra_words: { hanja: [], hangul: [], english: [] },
  settings: { key: [], value: [], updatedAt: [] },
});

/** A review row as a plain array, matching the dump's column order. */
type ReviewRow = [
  string,
  string,
  string,
  number,
  number | null,
  number | null,
  number | null,
  string,
  string | null,
];

const reviewRows = (dump: UserDataDump): Array<ReviewRow> => {
  const rows: Array<ReviewRow> = [];
  for (let i = 0; i < dump.reviews.hanja.length; i++) {
    rows.push([
      dump.reviews.hanja[i],
      dump.reviews.hangul[i],
      dump.reviews.mode[i],
      dump.reviews.state[i],
      dump.reviews.step[i],
      dump.reviews.stability[i],
      dump.reviews.difficulty[i],
      dump.reviews.due[i],
      dump.reviews.lastReviewed[i],
    ]);
  }
  return rows;
};

const settingsRows = (
  dump: UserDataDump
): Array<[string, string, string | null]> => {
  if (dump.settings === undefined) {
    return [];
  }
  const rows: Array<[string, string, string | null]> = [];
  for (let i = 0; i < dump.settings.key.length; i++) {
    rows.push([
      dump.settings.key[i],
      dump.settings.value[i],
      dump.settings.updatedAt[i],
    ]);
  }
  return rows;
};

const tagRows = (dump: UserDataDump): Array<[string, string, string]> => {
  const rows: Array<[string, string, string]> = [];
  for (let i = 0; i < dump.tags.hanja.length; i++) {
    rows.push([dump.tags.hanja[i], dump.tags.hangul[i], dump.tags.name[i]]);
  }
  return rows;
};

const extraWordRows = (dump: UserDataDump): Array<[string, string, string]> => {
  const rows: Array<[string, string, string]> = [];
  for (let i = 0; i < dump.extra_words.hanja.length; i++) {
    rows.push([
      dump.extra_words.hanja[i],
      dump.extra_words.hangul[i],
      dump.extra_words.english[i],
    ]);
  }
  return rows;
};

/**
 * Picks the winning row between two candidates for the same key.
 *
 * The primary comparison is the timestamp (last_reviewed / updated_at), with
 * NULL treated as oldest — an empty string sorts before any 'YYYY-MM-DD ...'
 * value. When the timestamps tie (or both are NULL), the fully serialized
 * rows are compared instead: that tiebreak is commutative, so whichever order
 * the two candidates arrive in, both devices pick the same winner and
 * compute the same merge.
 */
const lastWriterWins = <T extends Array<any>>(
  x: T,
  y: T,
  timestamp: (row: T) => string | null
): T => {
  const tx = timestamp(x) ?? "";
  const ty = timestamp(y) ?? "";
  if (tx !== ty) {
    return tx > ty ? x : y;
  }
  const sx = JSON.stringify(x);
  const sy = JSON.stringify(y);
  return sx >= sy ? x : y;
};

/**
 * Merges two dumps into one, pure and side-effect free:
 * - reviews: last-writer-wins per (hanja, hangul, mode) by last_reviewed.
 * - settings: last-writer-wins per key by updated_at.
 * - tags and extra words: pure unions, deduplicated on the full row.
 *
 * Dumps without a settings section (written before this feature) merge as if
 * they had an empty one, so the merged result always carries settings.
 */
export const mergeUserDataDump = (
  a: UserDataDump,
  b: UserDataDump
): UserDataDump => {
  const reviews = new Map<string, ReviewRow>();
  const addReviews = (rows: Array<ReviewRow>) => {
    for (const row of rows) {
      const key = `${row[0]}|${row[1]}|${row[2]}`;
      const existing = reviews.get(key);
      reviews.set(
        key,
        existing === undefined
          ? row
          : lastWriterWins(existing, row, (r) => r[8])
      );
    }
  };
  addReviews(reviewRows(a));
  addReviews(reviewRows(b));

  const settings = new Map<string, [string, string, string | null]>();
  const addSettings = (rows: Array<[string, string, string | null]>) => {
    for (const row of rows) {
      const existing = settings.get(row[0]);
      settings.set(
        row[0],
        existing === undefined
          ? row
          : lastWriterWins(existing, row, (r) => r[2])
      );
    }
  };
  addSettings(settingsRows(a));
  addSettings(settingsRows(b));

  // Tags and extra words are pure unions: the same row on both devices is
  // one row, different rows all survive. Dedupe on the full triple.
  const tags = new Map<string, [string, string, string]>();
  for (const row of [...tagRows(a), ...tagRows(b)]) {
    tags.set(`${row[0]}|${row[1]}|${row[2]}`, row);
  }
  const extraWords = new Map<string, [string, string, string]>();
  for (const row of [...extraWordRows(a), ...extraWordRows(b)]) {
    extraWords.set(`${row[0]}|${row[1]}|${row[2]}`, row);
  }

  const mergedSettings: SettingsDump = { key: [], value: [], updatedAt: [] };
  const merged: UserDataDump = {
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
    tags: { hanja: [], hangul: [], name: [] },
    extra_words: { hanja: [], hangul: [], english: [] },
    settings: mergedSettings,
  };
  for (const row of reviews.values()) {
    merged.reviews.hanja.push(row[0]);
    merged.reviews.hangul.push(row[1]);
    merged.reviews.mode.push(row[2]);
    merged.reviews.state.push(row[3]);
    merged.reviews.step.push(row[4]);
    merged.reviews.stability.push(row[5]);
    merged.reviews.difficulty.push(row[6]);
    merged.reviews.due.push(row[7]);
    merged.reviews.lastReviewed.push(row[8]);
  }
  for (const row of settings.values()) {
    mergedSettings.key.push(row[0]);
    mergedSettings.value.push(row[1]);
    mergedSettings.updatedAt.push(row[2]);
  }
  for (const row of tags.values()) {
    merged.tags.hanja.push(row[0]);
    merged.tags.hangul.push(row[1]);
    merged.tags.name.push(row[2]);
  }
  for (const row of extraWords.values()) {
    merged.extra_words.hanja.push(row[0]);
    merged.extra_words.hangul.push(row[1]);
    merged.extra_words.english.push(row[2]);
  }
  return merged;
};

/**
 * Serializes a dump into a canonical, order-independent string. Two dumps
 * holding the same rows canonicalize identically no matter what order their
 * rows arrived in, which is what makes delta detection ("does the merge
 * differ from local? from cloud?") reliable.
 */
export const canonicalizeUserDataDump = (dump: UserDataDump): string => {
  const sortRows = (rows: Array<Array<any>>): Array<string> =>
    rows.map((row) => JSON.stringify(row)).sort();
  return JSON.stringify({
    reviews: sortRows(reviewRows(dump)),
    tags: sortRows(tagRows(dump)),
    extra_words: sortRows(extraWordRows(dump)),
    // Older dumps have no settings section at all; canonicalize them as
    // null so they never falsely match a dump with (empty) settings.
    settings: dump.settings === undefined ? null : sortRows(settingsRows(dump)),
  });
};

// --- The sync engine ---------------------------------------------------

/** Bounded retries when the conditional write reports the cloud copy
 *  changed underneath us. Each retry re-reads, re-merges and re-compares. */
const MAX_WRITE_ATTEMPTS = 4;

/** Full-jitter exponential backoff base: 250ms, 500ms, 1s, ... so two
 *  devices racing a write do not stay in lockstep. */
const jitteredBackoff = (attempt: number): Promise<void> => {
  const cap = 250 * Math.pow(2, attempt);
  const delay = Math.random() * cap;
  return new Promise((resolve) => setTimeout(resolve, delay));
};

/** Guard against overlapping runs (launch sync + background trigger). */
let syncRunning = false;

const runSync = async (): Promise<void> => {
  if (!isNativeBridgeAvailable()) {
    return;
  }
  if (!(await getSyncEnabled())) {
    return;
  }
  for (let attempt = 0; ; attempt++) {
    const read = await cloudRead();
    if (!read.ok) {
      console.error("cloud read failed:", read.error);
      return;
    }
    // No ubiquity container (entitlement missing, iCloud off): silently
    // do nothing rather than surfacing an error to the user.
    if (read.available === false) {
      return;
    }
    let cloudDump: UserDataDump;
    if (read.exists === true && read.data !== undefined) {
      try {
        cloudDump = validateUserDataDump(JSON.parse(read.data));
      } catch (err) {
        // The cloud file is corrupt. Do not merge against it and do not
        // overwrite it: leave it alone and log.
        console.error("cloud dump is invalid, skipping sync:", err);
        return;
      }
    } else {
      cloudDump = emptyUserDataDump();
    }

    const localDump = await dumpUserData();
    const merged = mergeUserDataDump(localDump, cloudDump);
    const localCanon = canonicalizeUserDataDump(localDump);
    const mergedCanon = canonicalizeUserDataDump(merged);
    const cloudCanon = canonicalizeUserDataDump(cloudDump);

    if (mergedCanon !== localCanon) {
      // The merge differs from what this device has: import it.
      await importUserDataDump(merged);
    }
    if (mergedCanon === cloudCanon) {
      // Everything already agrees; nothing to push.
      return;
    }
    const write = await cloudWrite(
      read.fingerprint ?? "absent",
      JSON.stringify(merged)
    );
    if (write.ok) {
      return;
    }
    if (write.error !== "cloud changed" || attempt >= MAX_WRITE_ATTEMPTS - 1) {
      console.error("cloud write failed:", write.error);
      return;
    }
    // Another device wrote in the meantime: re-read, re-merge and retry
    // after a jittered pause.
    await jitteredBackoff(attempt);
  }
};

/**
 * Runs one sync pass. Called fire-and-forget from App startup (when sync is
 * enabled) and from the native background trigger. Safe to call at any
 * time: overlapping calls are suppressed, and every failure path logs and
 * returns instead of throwing.
 */
export const runUserDataSync = async (): Promise<void> => {
  if (syncRunning) {
    return;
  }
  syncRunning = true;
  try {
    await runSync();
  } catch (err) {
    console.error("user data sync failed:", err);
  } finally {
    syncRunning = false;
  }
};