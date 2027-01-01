CREATE TABLE reviews(
  hanja TEXT NOT NULL,
  hangul TEXT NOT NULL,
  -- Which review mode this progress row belongs to. The same card keeps
  -- independent schedules per mode (forward / backward / characters /
  -- practice). Legacy rows without a mode are migrated as 'backward'.
  mode TEXT NOT NULL DEFAULT 'backward',
  -- FSRS-4.5 card state: 1 = Learning, 2 = Review, 3 = Relearning
  -- (see src/scheduler/FSRS.ts). A card with no row here is brand-new.
  state INTEGER NOT NULL,
  -- Index into the learning/relearning step list while the card is in a
  -- step-based state; NULL once the card is in Review.
  step INTEGER,
  -- Days for retrievability to fall to 90%; NULL until first review.
  stability REAL,
  -- 1-10 difficulty measure; NULL until first review.
  difficulty REAL,
  -- When the card becomes due next ('YYYY-MM-DD HH:MM:SS', UTC).
  due DATETIME NOT NULL,
  last_reviewed DATETIME,
  FOREIGN KEY (hanja) REFERENCES word_list(hanja),
  FOREIGN KEY (hangul) REFERENCES word_list(hangul),
  PRIMARY KEY (hanja, hangul, mode)
);
