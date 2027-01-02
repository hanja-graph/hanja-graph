CREATE TABLE `vietnamese_example_sentences` (
  `hanja` text NOT NULL,
  `reading` text NOT NULL,
  `sentence` text NOT NULL,
  `rank` integer NOT NULL,
  PRIMARY KEY (`hanja`, `reading`, `rank`)
);