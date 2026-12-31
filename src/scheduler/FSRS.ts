/*
 * FSRS-4.5 spaced-repetition scheduler.
 *
 * A hand-rolled TypeScript port of the reference implementation in py-fsrs
 * v4.1.2 (open-spaced-repetition/py-fsrs), which is itself the canonical
 * FSRS-4.5 spec. The scheduler models each card with a state machine:
 *
 *   Learning --(Good through the last learning step / Easy)--> Review
 *   Review --(Again)--> Relearning --(Good / Easy)--> Review
 *
 * Scheduling is driven by two per-card parameters: `stability` (the time, in
 * days, for retrievability to fall to 90%) and `difficulty` (a 1-10 measure
 * of how hard the card is). The next interval is derived from stability and
 * the desired retention rate, so intervals adapt to each card's memory
 * model instead of using a fixed multiplier like SM-2's easiness factor.
 */

export enum State {
  Learning = 1,
  Review = 2,
  Relearning = 3,
}

export enum Rating {
  Again = 1,
  Hard = 2,
  Good = 3,
  Easy = 4,
}

const DECAY = -0.5;
const FACTOR = 0.9 ** (1 / DECAY) - 1;

const DAY_MS = 24 * 60 * 60 * 1000;

// Fuzz bands applied to review intervals of 2.5 days or more, so that cards
// that happen to share an interval do not all become due on the same day.
const FUZZ_RANGES: ReadonlyArray<{ start: number; end: number; factor: number }> = [
  { start: 2.5, end: 7.0, factor: 0.15 },
  { start: 7.0, end: 20.0, factor: 0.1 },
  { start: 20.0, end: Infinity, factor: 0.05 },
];

export interface FSRSParameters {
  /** The 19 model weights of the FSRS-4.5 algorithm. */
  readonly weights: ReadonlyArray<number>;
  /** Target probability of recall when a card becomes due. */
  readonly desiredRetention: number;
  /** Learning steps, in minutes, before a new card graduates to Review. */
  readonly learningStepsMinutes: ReadonlyArray<number>;
  /** Relearning steps, in minutes, after a review card is forgotten. */
  readonly relearningStepsMinutes: ReadonlyArray<number>;
  /** Upper bound on review intervals, in days. */
  readonly maximumIntervalDays: number;
  /** Whether to jitter review intervals (see FUZZ_RANGES). */
  readonly enableFuzzing: boolean;
}

/**
 * The default FSRS-4.5 parameters, matching the values py-fsrs ships with
 * (the weights are the default model trained on the FSRS survey data).
 */
export const defaultParameters = (): FSRSParameters => ({
  weights: [
    0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046,
    1.54575, 0.1192, 1.01925, 1.9395, 0.11, 0.29605, 2.2698, 0.2315,
    2.9898, 0.51655, 0.6621,
  ],
  desiredRetention: 0.9,
  learningStepsMinutes: [1, 10],
  relearningStepsMinutes: [10],
  maximumIntervalDays: 36500,
  enableFuzzing: true,
});

/**
 * One flashcard's FSRS state. Instances are immutable; `reviewCard` returns
 * a new card rather than mutating this one.
 *
 * `step` is the index into the learning or relearning step list while the
 * card is in a step-based state, and null once the card is in Review.
 * `stability` and `difficulty` are null until the card has been seen at
 * least once (i.e. for brand-new cards).
 */
export class FSRSCard {
  constructor(
    readonly state: State,
    readonly step: number | null,
    readonly stability: number | null,
    readonly difficulty: number | null,
    readonly due: Date,
    readonly lastReview: Date | null
  ) {}
}

/** A brand-new card: due immediately, no memory model yet. */
export const newCard = (now: Date = new Date()): FSRSCard =>
  new FSRSCard(State.Learning, 0, null, null, now, null);

/**
 * Maps a row from the legacy SM-2 `reviews` table (interval in days,
 * easiness factor, last-reviewed timestamp) onto an FSRS card so existing
 * study progress survives the migration. Cards that were never reviewed
 * successfully (zero or missing interval) become brand-new cards.
 */
export const cardFromLegacyReview = (
  interval: number | null,
  lastReviewed: string | null,
  now: Date = new Date()
): FSRSCard => {
  if (interval === null || interval <= 0 || lastReviewed === null) {
    return newCard(now);
  }
  const lastReview = parseSqlDateTime(lastReviewed);
  const due = new Date(lastReview.getTime() + Math.round(interval) * DAY_MS);
  return new FSRSCard(
    State.Review,
    null,
    interval,
    // SM-2 carried no difficulty analogue; a neutral 5.0 lets FSRS learn
    // the card's difficulty from its next reviews.
    5.0,
    due,
    lastReview
  );
};

/**
 * Parses the timestamp format SQLite's datetime() functions store
 * ('YYYY-MM-DD HH:MM:SS'). Those strings are UTC without a zone marker, so
 * a bare timestamp gets an explicit 'Z' rather than being interpreted as
 * local time (which would shift it by the machine's UTC offset). Falls back
 * to a general Date parse.
 */
export const parseSqlDateTime = (value: string): Date => {
  const iso = value.includes("T") ? value : value.replace(" ", "T");
  const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/.test(iso);
  const parsed = new Date(hasZone ? iso : `${iso}Z`);
  if (!isNaN(parsed.getTime())) {
    return parsed;
  }
  return new Date(value);
};

/**
 * Formats a Date the way SQLite's datetime('now') stores timestamps, so
 * values written by this app and values written by SQLite sort and compare
 * identically.
 */
export const formatSqlDateTime = (date: Date): string =>
  date.toISOString().slice(0, 19).replace("T", " ");

/**
 * The predicted probability that the card is recalled at `now`, per the
 * FSRS-4.5 forgetting curve.
 */
export const retrievability = (card: FSRSCard, now: Date): number => {
  if (card.lastReview === null || card.stability === null) {
    return 0;
  }
  const elapsedDays = Math.max(
    0,
    Math.floor((now.getTime() - card.lastReview.getTime()) / DAY_MS)
  );
  return (1 + (FACTOR * elapsedDays) / card.stability) ** DECAY;
};

/**
 * Reviews a card with the given rating and returns the card's new state.
 *
 * `random` is injectable so tests can make fuzzing deterministic; it must
 * return a value in [0, 1).
 */
export const reviewCard = (
  rating: Rating,
  card: FSRSCard,
  params: FSRSParameters = defaultParameters(),
  now: Date = new Date(),
  random: () => number = Math.random
): FSRSCard => {
  const w = params.weights;
  const daysSinceLastReview =
    card.lastReview !== null
      ? Math.floor((now.getTime() - card.lastReview.getTime()) / DAY_MS)
      : null;

  let state = card.state;
  let step = card.step;
  let stability = card.stability;
  let difficulty = card.difficulty;

  if (state === State.Learning || state === State.Relearning) {
    // Brand-new card (or a card whose memory model was never computed):
    // seed stability and difficulty from the rating.
    if (stability === null || difficulty === null) {
      stability = initialStability(rating, w);
      difficulty = initialDifficulty(rating, w);
    } else if (daysSinceLastReview !== null && daysSinceLastReview < 1) {
      stability = shortTermStability(stability, rating, w);
      difficulty = nextDifficulty(difficulty, rating, w);
    } else {
      stability = nextStability(
        difficulty,
        stability,
        retrievability(card, now),
        rating,
        w
      );
      difficulty = nextDifficulty(difficulty, rating, w);
    }
  } else {
    // Review state.
    if (daysSinceLastReview !== null && daysSinceLastReview < 1) {
      stability = shortTermStability(stability as number, rating, w);
      difficulty = nextDifficulty(difficulty as number, rating, w);
    } else {
      stability = nextStability(
        difficulty as number,
        stability as number,
        retrievability(card, now),
        rating,
        w
      );
      difficulty = nextDifficulty(difficulty as number, rating, w);
    }
  }

  let nextIntervalMs: number;
  if (state === State.Learning) {
    const steps = params.learningStepsMinutes;
    if (steps.length === 0 || (step as number) > steps.length) {
      // No learning steps (or the card came from a scheduler with more
      // steps): graduate straight to Review.
      state = State.Review;
      step = null;
      nextIntervalMs = nextIntervalDays(stability, params) * DAY_MS;
    } else if (rating === Rating.Again) {
      step = 0;
      nextIntervalMs = steps[step] * 60 * 1000;
    } else if (rating === Rating.Hard) {
      // The step stays the same; only the interval within it changes.
      if (step === 0 && steps.length === 1) {
        nextIntervalMs = steps[0] * 1.5 * 60 * 1000;
      } else if (step === 0 && steps.length >= 2) {
        nextIntervalMs = ((steps[0] + steps[1]) / 2.0) * 60 * 1000;
      } else {
        nextIntervalMs = steps[step as number] * 60 * 1000;
      }
    } else if (rating === Rating.Good) {
      if ((step as number) + 1 === steps.length) {
        // Last step: graduate to Review.
        state = State.Review;
        step = null;
        nextIntervalMs = nextIntervalDays(stability, params) * DAY_MS;
      } else {
        step = (step as number) + 1;
        nextIntervalMs = steps[step] * 60 * 1000;
      }
    } else {
      // Easy: graduate immediately.
      state = State.Review;
      step = null;
      nextIntervalMs = nextIntervalDays(stability, params) * DAY_MS;
    }
  } else if (state === State.Review) {
    if (rating === Rating.Again) {
      if (params.relearningStepsMinutes.length === 0) {
        // No relearning steps: schedule by the memory model alone.
        nextIntervalMs = nextIntervalDays(stability, params) * DAY_MS;
      } else {
        state = State.Relearning;
        step = 0;
        nextIntervalMs = params.relearningStepsMinutes[step] * 60 * 1000;
      }
    } else {
      nextIntervalMs = nextIntervalDays(stability, params) * DAY_MS;
    }
  } else {
    // Relearning.
    const steps = params.relearningStepsMinutes;
    if (steps.length === 0 || (step as number) > steps.length) {
      state = State.Review;
      step = null;
      nextIntervalMs = nextIntervalDays(stability, params) * DAY_MS;
    } else if (rating === Rating.Again) {
      step = 0;
      nextIntervalMs = steps[step] * 60 * 1000;
    } else if (rating === Rating.Hard) {
      if (step === 0 && steps.length === 1) {
        nextIntervalMs = steps[0] * 1.5 * 60 * 1000;
      } else if (step === 0 && steps.length >= 2) {
        nextIntervalMs = ((steps[0] + steps[1]) / 2.0) * 60 * 1000;
      } else {
        nextIntervalMs = steps[step as number] * 60 * 1000;
      }
    } else if (rating === Rating.Good) {
      if ((step as number) + 1 === steps.length) {
        state = State.Review;
        step = null;
        nextIntervalMs = nextIntervalDays(stability, params) * DAY_MS;
      } else {
        step = (step as number) + 1;
        nextIntervalMs = steps[step] * 60 * 1000;
      }
    } else {
      state = State.Review;
      step = null;
      nextIntervalMs = nextIntervalDays(stability, params) * DAY_MS;
    }
  }

  if (params.enableFuzzing && state === State.Review) {
    nextIntervalMs = fuzzedIntervalMs(nextIntervalMs, params, random);
  }

  return new FSRSCard(
    state,
    step,
    stability,
    difficulty,
    new Date(now.getTime() + nextIntervalMs),
    now
  );
};

const initialStability = (rating: Rating, w: ReadonlyArray<number>): number =>
  Math.max(w[rating - 1], 0.1);

const initialDifficulty = (rating: Rating, w: ReadonlyArray<number>): number => {
  const initial = w[4] - Math.exp(w[5] * (rating - 1)) + 1;
  return Math.min(Math.max(initial, 1.0), 10.0);
};

/** The interval, in whole days, at which retrievability hits the target. */
const nextIntervalDays = (
  stability: number,
  params: FSRSParameters
): number => {
  const interval =
    (stability / FACTOR) * (params.desiredRetention ** (1 / DECAY) - 1);
  const rounded = Math.max(Math.round(interval), 1);
  return Math.min(rounded, params.maximumIntervalDays);
};

const shortTermStability = (
  stability: number,
  rating: Rating,
  w: ReadonlyArray<number>
): number => stability * Math.exp(w[17] * (rating - 3 + w[18]));

const nextDifficulty = (
  difficulty: number,
  rating: Rating,
  w: ReadonlyArray<number>
): number => {
  const arg1 = initialDifficulty(Rating.Easy, w);
  const deltaDifficulty = -(w[6] * (rating - 3));
  const linearDamping = ((10.0 - difficulty) * deltaDifficulty) / 9.0;
  const arg2 = difficulty + linearDamping;
  const meanReversion = w[7] * arg1 + (1 - w[7]) * arg2;
  return Math.min(Math.max(meanReversion, 1.0), 10.0);
};

const nextStability = (
  difficulty: number,
  stability: number,
  retrievability: number,
  rating: Rating,
  w: ReadonlyArray<number>
): number => {
  if (rating === Rating.Again) {
    return nextForgetStability(difficulty, stability, retrievability, w);
  }
  return nextRecallStability(
    difficulty,
    stability,
    retrievability,
    rating,
    w
  );
};

const nextForgetStability = (
  difficulty: number,
  stability: number,
  retrievability: number,
  w: ReadonlyArray<number>
): number => {
  const longTerm =
    w[11] *
    difficulty ** -w[12] *
    ((stability + 1) ** w[13] - 1) *
    Math.exp((1 - retrievability) * w[14]);
  const shortTerm = stability / Math.exp(w[17] * w[18]);
  return Math.min(longTerm, shortTerm);
};

const nextRecallStability = (
  difficulty: number,
  stability: number,
  retrievability: number,
  rating: Rating,
  w: ReadonlyArray<number>
): number => {
  const hardPenalty = rating === Rating.Hard ? w[15] : 1;
  const easyBonus = rating === Rating.Easy ? w[16] : 1;
  return (
    stability *
    (1 +
      Math.exp(w[8]) *
        (11 - difficulty) *
        stability ** -w[9] *
        (Math.exp((1 - retrievability) * w[10]) - 1) *
        hardPenalty *
        easyBonus)
  );
};

/**
 * Jitters a review interval by a small random amount so cards scheduled on
 * the same day do not stay in lockstep. Intervals below 2.5 days are left
 * untouched.
 */
const fuzzedIntervalMs = (
  intervalMs: number,
  params: FSRSParameters,
  random: () => number
): number => {
  const intervalDays = intervalMs / DAY_MS;
  if (intervalDays < 2.5) {
    return intervalMs;
  }
  let delta = 1.0;
  for (const range of FUZZ_RANGES) {
    delta +=
      range.factor * Math.max(Math.min(intervalDays, range.end) - range.start, 0.0);
  }
  let minIvl = Math.max(2, Math.round(intervalDays - delta));
  let maxIvl = Math.min(Math.round(intervalDays + delta), params.maximumIntervalDays);
  minIvl = Math.min(minIvl, maxIvl);
  const fuzzed = random() * (maxIvl - minIvl + 1) + minIvl;
  return Math.min(Math.round(fuzzed), params.maximumIntervalDays) * DAY_MS;
};