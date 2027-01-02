import { describe, it, expect } from "vitest";
import {
  mergeUserDataDump,
  canonicalizeUserDataDump,
  emptyUserDataDump,
} from "../data/UserDataSync";
import type { UserDataDump } from "../data/CardDataProvider";

const mkDump = (): UserDataDump => ({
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

/** Adds one review row to a dump. */
const addReview = (
  dump: UserDataDump,
  hanja: string,
  hangul: string,
  mode: string,
  state: number,
  due: string,
  lastReviewed: string | null
) => {
  dump.reviews.hanja.push(hanja);
  dump.reviews.hangul.push(hangul);
  dump.reviews.mode.push(mode);
  dump.reviews.state.push(state);
  dump.reviews.step.push(null);
  dump.reviews.stability.push(null);
  dump.reviews.difficulty.push(null);
  dump.reviews.due.push(due);
  dump.reviews.lastReviewed.push(lastReviewed);
};

/** Adds one settings row to a dump. */
const addSetting = (
  dump: UserDataDump,
  key: string,
  value: string,
  updatedAt: string | null
) => {
  dump.settings!.key.push(key);
  dump.settings!.value.push(value);
  dump.settings!.updatedAt.push(updatedAt);
};

describe("mergeUserDataDump", () => {
  it("merges two empty dumps into an empty dump", () => {
    const merged = mergeUserDataDump(emptyUserDataDump(), emptyUserDataDump());
    expect(merged.reviews.hanja).toEqual([]);
    expect(merged.tags.hanja).toEqual([]);
    expect(merged.extra_words.hanja).toEqual([]);
    expect(merged.settings!.key).toEqual([]);
  });

  it("keeps both reviews when they have different keys", () => {
    const a = mkDump();
    const b = mkDump();
    addReview(a, "空", "빔", "backward", 1, "2026-01-01 00:00:00", null);
    addReview(b, "山", "산", "forward", 2, "2026-01-02 00:00:00", null);
    const merged = mergeUserDataDump(a, b);
    expect(merged.reviews.hanja.length).toBe(2);
  });

  it("keeps the newer review for the same key", () => {
    const a = mkDump();
    const b = mkDump();
    addReview(a, "空", "빔", "backward", 1, "2026-01-01 00:00:00", null);
    addReview(b, "空", "빔", "backward", 5, "2026-02-01 00:00:00", null);
    const merged = mergeUserDataDump(a, b);
    expect(merged.reviews.hanja.length).toBe(1);
    expect(merged.reviews.state[0]).toBe(5);
  });

  it("last-writer-wins for reviews is symmetric", () => {
    const a = mkDump();
    const b = mkDump();
    addReview(a, "空", "빔", "backward", 1, "2026-01-01 00:00:00", null);
    addReview(b, "空", "빔", "backward", 5, "2026-02-01 00:00:00", null);
    const ab = mergeUserDataDump(a, b);
    const ba = mergeUserDataDump(b, a);
    expect(canonicalizeUserDataDump(ab)).toBe(canonicalizeUserDataDump(ba));
  });

  it("treats NULL timestamps as oldest", () => {
    const a = mkDump();
    const b = mkDump();
    // a's row has no timestamp; b's has one. b wins even if b is "older"
    // by nothing else — NULL sorts before any datetime string.
    addReview(a, "空", "빔", "backward", 1, "2099-01-01 00:00:00", null);
    addReview(b, "空", "빔", "backward", 9, "2020-01-01 00:00:00", "2026-01-01 00:00:00");
    const merged = mergeUserDataDump(a, b);
    expect(merged.reviews.state[0]).toBe(9);
  });

  it("ties on timestamp are broken by serialized row, commutatively", () => {
    const a = mkDump();
    const b = mkDump();
    addReview(a, "空", "빔", "backward", 1, "2026-01-01 00:00:00", "2026-05-05 12:00:00");
    addReview(b, "空", "빔", "backward", 2, "2026-01-01 00:00:00", "2026-05-05 12:00:00");
    const ab = mergeUserDataDump(a, b);
    const ba = mergeUserDataDump(b, a);
    // Whichever row wins, both orderings must agree.
    expect(canonicalizeUserDataDump(ab)).toBe(canonicalizeUserDataDump(ba));
    expect(ab.reviews.state[0]).toBe(ba.reviews.state[0]);
  });

  it("last-writer-wins for settings is symmetric", () => {
    const a = mkDump();
    const b = mkDump();
    addSetting(a, "enabled_languages", '["korean"]', "2026-01-01 00:00:00");
    addSetting(b, "enabled_languages", '["korean","japanese"]', "2026-02-01 00:00:00");
    addSetting(b, "default_deck", "mydeck", null);
    const ab = mergeUserDataDump(a, b);
    const ba = mergeUserDataDump(b, a);
    expect(canonicalizeUserDataDump(ab)).toBe(canonicalizeUserDataDump(ba));
    const idx = ab.settings!.key.indexOf("enabled_languages");
    expect(ab.settings!.value[idx]).toBe('["korean","japanese"]');
  });

  it("tags and extra words are pure unions", () => {
    const a = mkDump();
    const b = mkDump();
    a.tags.hanja.push("空");
    a.tags.hangul.push("빔");
    a.tags.name.push("sky");
    b.tags.hanja.push("空");
    b.tags.hangul.push("빔");
    b.tags.name.push("sky");
    b.tags.hanja.push("山");
    b.tags.hangul.push("산");
    b.tags.name.push("mountain");
    const merged = mergeUserDataDump(a, b);
    expect(merged.tags.hanja.length).toBe(2);
    expect(merged.tags.name.sort()).toEqual(["mountain", "sky"]);
  });

  it("merges dumps without a settings section", () => {
    const a = mkDump();
    const b = mkDump();
    addReview(a, "空", "빔", "backward", 1, "2026-01-01 00:00:00", null);
    delete (b as { settings?: unknown }).settings;
    addReview(b, "山", "산", "forward", 2, "2026-01-02 00:00:00", null);
    const merged = mergeUserDataDump(a, b);
    expect(merged.reviews.hanja.length).toBe(2);
    // Merged result always carries a settings section.
    expect(merged.settings).toBeDefined();
    expect(merged.settings!.key).toEqual([]);
  });

  it("sync_enabled participates in the merge", () => {
    const a = mkDump();
    const b = mkDump();
    addSetting(a, "sync_enabled", "1", "2026-01-01 00:00:00");
    addSetting(b, "sync_enabled", "0", "2026-02-01 00:00:00");
    const merged = mergeUserDataDump(a, b);
    expect(merged.settings!.value[0]).toBe("0");
  });
});

describe("canonicalizeUserDataDump", () => {
  it("is order-independent", () => {
    const a = mkDump();
    const b = mkDump();
    addReview(a, "空", "빔", "backward", 1, "2026-01-01 00:00:00", null);
    addReview(a, "山", "산", "forward", 2, "2026-01-02 00:00:00", null);
    addReview(b, "山", "산", "forward", 2, "2026-01-02 00:00:00", null);
    addReview(b, "空", "빔", "backward", 1, "2026-01-01 00:00:00", null);
    expect(canonicalizeUserDataDump(a)).toBe(canonicalizeUserDataDump(b));
  });

  it("distinguishes different dumps", () => {
    const a = mkDump();
    const b = mkDump();
    addReview(a, "空", "빔", "backward", 1, "2026-01-01 00:00:00", null);
    addReview(b, "空", "빔", "backward", 2, "2026-01-01 00:00:00", null);
    expect(canonicalizeUserDataDump(a)).not.toBe(
      canonicalizeUserDataDump(b)
    );
  });

  it("treats a missing settings section as distinct from an empty one", () => {
    const a = mkDump();
    const b = mkDump();
    delete (b as { settings?: unknown }).settings;
    expect(canonicalizeUserDataDump(a)).not.toBe(
      canonicalizeUserDataDump(b)
    );
  });
});