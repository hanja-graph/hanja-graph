import { expect, test } from "vitest";
import {
  FSRSCard,
  Rating,
  State,
  cardFromLegacyReview,
  defaultParameters,
  formatSqlDateTime,
  newCard,
  parseSqlDateTime,
  retrievability,
  reviewCard,
} from "../scheduler/FSRS.js";

/**
 * Tests for the hand-rolled FSRS-4.5 scheduler in src/scheduler/FSRS.ts.
 *
 * The port was verified line-by-line against py-fsrs v4.1.2
 * (open-spaced-repetition/py-fsrs, tag v4.1.2). These tests pin down the
 * behaviour that matters to the app: the state machine, learning/relearning
 * step handling, memory-model monotonicity, fuzz bands, and the legacy
 * SM-2 migration mapping. Fuzzing is disabled (or `random` is injected) so
 * interval assertions are deterministic.
 */

// Fixed clock so "now" is stable across every assertion.
const NOW = new Date("2026-12-31T12:00:00.000Z");

const noFuzz = () => {
  const params = defaultParameters();
  return { ...params, enableFuzzing: false };
};

const days = (n: number) => n * 24 * 60 * 60 * 1000;
const minutes = (n: number) => n * 60 * 1000;

const minutesUntilDue = (card: FSRSCard, now: Date = NOW) =>
  (card.due.getTime() - now.getTime()) / minutes(1);

const daysUntilDue = (card: FSRSCard, now: Date = NOW) =>
  (card.due.getTime() - now.getTime()) / days(1);

test("a brand-new card is due immediately with no memory model", () => {
  const card = newCard(NOW);
  expect(card.state).toBe(State.Learning);
  expect(card.step).toBe(0);
  expect(card.stability).toBeNull();
  expect(card.difficulty).toBeNull();
  expect(card.due.getTime()).toBe(NOW.getTime());
  expect(card.lastReview).toBeNull();
});

test("new card + Again seeds stability/difficulty from the rating and stays at step 0", () => {
  const card = reviewCard(Rating.Again, newCard(NOW), noFuzz(), NOW);
  expect(card.state).toBe(State.Learning);
  expect(card.step).toBe(0);
  // Default weights: w[0] = 0.40255 days initial stability for Again.
  expect(card.stability).toBeCloseTo(0.40255, 5);
  // w[4] - exp(w[5] * 0) + 1 = 7.1949 for Again.
  expect(card.difficulty).toBeCloseTo(7.1949, 4);
  expect(minutesUntilDue(card)).toBeCloseTo(1, 5);
});

test("new card + Good advances to the next learning step", () => {
  const card = reviewCard(Rating.Good, newCard(NOW), noFuzz(), NOW);
  expect(card.state).toBe(State.Learning);
  expect(card.step).toBe(1);
  // w[2] = 3.173 days initial stability for Good.
  expect(card.stability).toBeCloseTo(3.173, 5);
  // w[4] - exp(w[5] * 2) + 1 ≈ 5.28 for Good.
  expect(card.difficulty).toBeCloseTo(5.2824, 3);
  expect(minutesUntilDue(card)).toBeCloseTo(10, 5);
});

test("learning + Good on the last step graduates to Review", () => {
  const learning = reviewCard(Rating.Good, newCard(NOW), noFuzz(), NOW);
  const graduated = reviewCard(
    Rating.Good,
    learning,
    noFuzz(),
    new Date(NOW.getTime() + minutes(10))
  );
  expect(graduated.state).toBe(State.Review);
  expect(graduated.step).toBeNull();
  // First review interval is at least one day.
  expect(daysUntilDue(graduated, new Date(NOW.getTime() + minutes(10)))).toBeGreaterThanOrEqual(1);
});

test("learning + Easy graduates to Review immediately", () => {
  const card = reviewCard(Rating.Easy, newCard(NOW), noFuzz(), NOW);
  expect(card.state).toBe(State.Review);
  expect(card.step).toBeNull();
  // w[3] = 15.69105 days initial stability for Easy.
  expect(card.stability).toBeCloseTo(15.69105, 5);
  // w[4] - exp(w[5] * (rating - 1)) + 1 ≈ 3.2245 for Easy.
  expect(card.difficulty).toBeCloseTo(3.2245, 4);
  expect(daysUntilDue(card)).toBeGreaterThanOrEqual(1);
});

test("learning + Again after advancing stays at step 0", () => {
  const learning = reviewCard(Rating.Good, newCard(NOW), noFuzz(), NOW);
  const again = reviewCard(Rating.Again, learning, noFuzz(), NOW);
  expect(again.state).toBe(State.Learning);
  expect(again.step).toBe(0);
  expect(minutesUntilDue(again)).toBeCloseTo(1, 5);
});

test("learning + Hard keeps the step and shortens the interval", () => {
  // Two learning steps: Hard at step 0 schedules the midpoint of the two
  // steps ((1 + 10) / 2 = 5.5 minutes).
  const card = reviewCard(Rating.Hard, newCard(NOW), noFuzz(), NOW);
  expect(card.state).toBe(State.Learning);
  expect(card.step).toBe(0);
  expect(minutesUntilDue(card)).toBeCloseTo(5.5, 5);
});

test("learning + Hard with a single step schedules 1.5x the step", () => {
  const params = { ...defaultParameters(), enableFuzzing: false, learningStepsMinutes: [1] };
  const card = reviewCard(Rating.Hard, newCard(NOW), params, NOW);
  expect(card.state).toBe(State.Learning);
  expect(card.step).toBe(0);
  expect(minutesUntilDue(card)).toBeCloseTo(1.5, 5);
});

test("review + Again moves to Relearning at step 0", () => {
  const review = new FSRSCard(State.Review, null, 10, 5, NOW, NOW);
  const card = reviewCard(Rating.Again, review, noFuzz(), NOW);
  expect(card.state).toBe(State.Relearning);
  expect(card.step).toBe(0);
  // Relearning step of 10 minutes; forget-stability is capped by
  // stability / exp(w[17] * w[18]).
  expect(minutesUntilDue(card)).toBeCloseTo(10, 5);
  expect(card.stability).toBeLessThanOrEqual(10 / Math.exp(0.51655 * 0.6621) + 1e-9);
});

test("relearning + Again stays at step 0", () => {
  const relearning = new FSRSCard(State.Relearning, 0, 2, 6, NOW, NOW);
  const card = reviewCard(Rating.Again, relearning, noFuzz(), NOW);
  expect(card.state).toBe(State.Relearning);
  expect(card.step).toBe(0);
  expect(minutesUntilDue(card)).toBeCloseTo(10, 5);
});

test("relearning + Good graduates back to Review", () => {
  const relearning = new FSRSCard(State.Relearning, 0, 2, 6, NOW, NOW);
  const card = reviewCard(Rating.Good, relearning, noFuzz(), NOW);
  expect(card.state).toBe(State.Review);
  expect(card.step).toBeNull();
  expect(daysUntilDue(card)).toBeGreaterThanOrEqual(1);
});

test("review + Again with no relearning steps stays in Review", () => {
  const params = { ...defaultParameters(), enableFuzzing: false, relearningStepsMinutes: [] };
  const review = new FSRSCard(State.Review, null, 10, 5, NOW, NOW);
  const card = reviewCard(Rating.Again, review, params, NOW);
  expect(card.state).toBe(State.Review);
  expect(card.step).toBeNull();
  // Scheduled by the memory model alone (forget stability, ~1 day floor).
  expect(daysUntilDue(card)).toBeGreaterThanOrEqual(1);
});

test("review + Hard gives a shorter interval than Good, which is shorter than Easy", () => {
  const review = new FSRSCard(State.Review, null, 10, 5, NOW, NOW);
  const nextDay = new Date(NOW.getTime() + days(1));
  const hard = reviewCard(Rating.Hard, review, noFuzz(), nextDay);
  const good = reviewCard(Rating.Good, review, noFuzz(), nextDay);
  const easy = reviewCard(Rating.Easy, review, noFuzz(), nextDay);
  expect(daysUntilDue(hard, nextDay)).toBeLessThan(daysUntilDue(good, nextDay));
  expect(daysUntilDue(good, nextDay)).toBeLessThan(daysUntilDue(easy, nextDay));
});

test("repeated successful reviews grow stability (memory model learns)", () => {
  let card = newCard(NOW);
  // Graduate through the learning steps with Good.
  card = reviewCard(Rating.Good, card, noFuzz(), NOW);
  card = reviewCard(Rating.Good, card, noFuzz(), new Date(NOW.getTime() + minutes(10)));
  expect(card.state).toBe(State.Review);
  let lastStability = card.stability as number;
  let day = 0;
  for (const gap of [1, 3, 7, 14]) {
    const at = new Date(NOW.getTime() + days(gap));
    card = reviewCard(Rating.Good, card, noFuzz(), at);
    expect(card.state).toBe(State.Review);
    expect(card.stability as number).toBeGreaterThan(lastStability);
    lastStability = card.stability as number;
    day = gap;
  }
  expect(day).toBe(14);
});

test("a forgotten review card gets a shorter interval than a recalled one", () => {
  const review = new FSRSCard(State.Review, null, 10, 5, NOW, NOW);
  const nextDay = new Date(NOW.getTime() + days(2));
  const forgotten = reviewCard(Rating.Again, review, noFuzz(), nextDay);
  const recalled = reviewCard(Rating.Good, review, noFuzz(), nextDay);
  // Forget stability is capped by stability / exp(w[17]*w[18]) ≈ 3.9 days,
  // well below the recall interval.
  expect(forgotten.stability as number).toBeLessThan(4);
  expect(recalled.stability as number).toBeGreaterThan(10);
});

test("difficulty rises with Again and falls with Easy", () => {
  const easy = reviewCard(Rating.Easy, newCard(NOW), noFuzz(), NOW);
  const again = reviewCard(Rating.Again, newCard(NOW), noFuzz(), NOW);
  expect(again.difficulty as number).toBeGreaterThan(easy.difficulty as number);

  const review = new FSRSCard(State.Review, null, 10, 5, NOW, NOW);
  const nextDay = new Date(NOW.getTime() + days(1));
  const harder = reviewCard(Rating.Again, review, noFuzz(), nextDay);
  const easier = reviewCard(Rating.Easy, review, noFuzz(), nextDay);
  expect(harder.difficulty as number).toBeGreaterThan(5);
  expect(easier.difficulty as number).toBeLessThan(5);
});

test("difficulty is clamped to the 1-10 range", () => {
  const review = new FSRSCard(State.Review, null, 10, 9.9, NOW, NOW);
  const nextDay = new Date(NOW.getTime() + days(1));
  const card = reviewCard(Rating.Again, review, noFuzz(), nextDay);
  expect(card.difficulty as number).toBeLessThanOrEqual(10);
  const easy = reviewCard(Rating.Easy, new FSRSCard(State.Review, null, 10, 1.1, NOW, NOW), noFuzz(), nextDay);
  expect(easy.difficulty as number).toBeGreaterThanOrEqual(1);
});

test("intervals are capped at maximumIntervalDays", () => {
  const params = { ...defaultParameters(), enableFuzzing: false, maximumIntervalDays: 100 };
  const review = new FSRSCard(State.Review, null, 100000, 5, NOW, NOW);
  const card = reviewCard(Rating.Easy, review, params, NOW);
  expect(daysUntilDue(card)).toBeLessThanOrEqual(100);
});

test("fuzz keeps review intervals inside the fuzz band", () => {
  const params = defaultParameters();
  const review = new FSRSCard(State.Review, null, 10, 5, NOW, NOW);
  // Same-day review takes the short-term path, so stability grows to
  // 10 * exp(w[17] * w[18]) ≈ 14.08 days and the pre-fuzz interval is
  // 14 days: delta = 1 + 0.15*(7-2.5) + 0.1*(14-7) = 2.375, band [12, 16].
  // py-fsrs draws random() * (max - min + 1) + min, so the top of the band
  // can round up to max + 1.
  const low = reviewCard(Rating.Good, review, params, NOW, () => 0);
  const high = reviewCard(Rating.Good, review, params, NOW, () => 0.999999);
  expect(daysUntilDue(low)).toBe(12);
  expect(daysUntilDue(high)).toBe(17);
  expect(daysUntilDue(low)).toBeLessThan(daysUntilDue(high));
});

test("fuzz is skipped below 2.5 days", () => {
  const params = defaultParameters();
  // A card with tiny stability schedules a sub-2.5-day interval; fuzz must
  // not touch it, so random=0 and random=1 must give the same result.
  const review = new FSRSCard(State.Review, null, 0.5, 5, NOW, NOW);
  const a = reviewCard(Rating.Hard, review, params, NOW, () => 0);
  const b = reviewCard(Rating.Hard, review, params, NOW, () => 0.999999);
  expect(daysUntilDue(a)).toBe(daysUntilDue(b));
  expect(daysUntilDue(a)).toBeLessThan(2.5);
});

test("fuzz respects maximumIntervalDays", () => {
  const params = { ...defaultParameters(), maximumIntervalDays: 3 };
  const review = new FSRSCard(State.Review, null, 50, 5, NOW, NOW);
  const card = reviewCard(Rating.Easy, review, params, NOW, () => 0.999999);
  expect(daysUntilDue(card)).toBeLessThanOrEqual(3);
});

test("retrievability is ~0.9 at the stability horizon", () => {
  const card = new FSRSCard(State.Review, null, 10, 5, NOW, NOW);
  const atHorizon = new Date(NOW.getTime() + days(10));
  expect(retrievability(card, atHorizon)).toBeCloseTo(0.9, 2);
  // Retrievability decays with elapsed time.
  const later = new Date(NOW.getTime() + days(30));
  expect(retrievability(card, later)).toBeLessThan(retrievability(card, atHorizon));
  // A brand-new card has no retrievability.
  expect(retrievability(newCard(NOW), NOW)).toBe(0);
});

test("same-day reviews use short-term stability", () => {
  const review = new FSRSCard(State.Review, null, 10, 5, NOW, NOW);
  // Reviewed a few minutes later (well inside the same day).
  const soon = new Date(NOW.getTime() + minutes(30));
  const card = reviewCard(Rating.Good, review, noFuzz(), soon);
  // Short-term stability: stability * exp(w[17] * (rating - 3 + w[18]))
  // = 10 * exp(0.51655 * 0.6621) ≈ 14.08 days for Good.
  expect(card.stability as number).toBeCloseTo(10 * Math.exp(0.51655 * 0.6621), 3);
});

test("cardFromLegacyReview maps SM-2 rows onto FSRS state", () => {
  const card = cardFromLegacyReview(
    30,
    "2026-12-01 10:00:00",
    NOW
  );
  expect(card.state).toBe(State.Review);
  expect(card.step).toBeNull();
  expect(card.stability).toBe(30);
  expect(card.difficulty).toBe(5.0);
  const lastReview = parseSqlDateTime("2026-12-01 10:00:00");
  expect(card.lastReview?.getTime()).toBe(lastReview.getTime());
  expect(card.due.getTime()).toBe(lastReview.getTime() + 30 * 24 * 60 * 60 * 1000);
});

test("cardFromLegacyReview treats unreviewed cards as new", () => {
  expect(cardFromLegacyReview(0, "2026-12-01 10:00:00", NOW).state).toBe(State.Learning);
  expect(cardFromLegacyReview(null, null, NOW).stability).toBeNull();
  expect(cardFromLegacyReview(5, null, NOW).step).toBe(0);
});

test("SQLite datetime round-trips through parse and format", () => {
  const date = new Date("2026-12-31T12:34:56.000Z");
  const formatted = formatSqlDateTime(date);
  expect(formatted).toBe("2026-12-31 12:34:56");
  expect(parseSqlDateTime(formatted).getTime()).toBe(date.getTime());
});

test("reviewCard is deterministic under an injected random", () => {
  const params = defaultParameters();
  const review = new FSRSCard(State.Review, null, 10, 5, NOW, NOW);
  const a = reviewCard(Rating.Good, review, params, NOW, () => 0.5);
  const b = reviewCard(Rating.Good, review, params, NOW, () => 0.5);
  expect(a.due.getTime()).toBe(b.due.getTime());
  expect(a.stability).toBe(b.stability);
  expect(a.difficulty).toBe(b.difficulty);
});