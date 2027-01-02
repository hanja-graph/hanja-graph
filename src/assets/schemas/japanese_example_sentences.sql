CREATE TABLE `japanese_example_sentences` (
  `hanja` text,
  `reading` text NOT NULL,
  `sentence` text NOT NULL,
  `rank` integer NOT NULL,
  PRIMARY KEY (`hanja`, `reading`, `rank`)
);