CREATE TABLE `korean_example_sentences` (
  `hangul` text NOT NULL,
  `sentence` text NOT NULL,
  `rank` integer NOT NULL,
  PRIMARY KEY (`hangul`, `rank`)
);