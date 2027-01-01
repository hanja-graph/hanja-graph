CREATE TABLE `vietnamese_word_list` (
  `hanja` text,
  `reading` text NOT NULL,
  `english` text NOT NULL,
  `word_type` text NOT NULL,
  `priority` integer,
  `source` text NOT NULL,
  PRIMARY KEY (source, hanja, reading, english),
  CONSTRAINT UC_HanjaReading UNIQUE (source, hanja, reading)
);