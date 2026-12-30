CREATE TABLE `japanese_word_list` (
  `hanja` text,
  `reading` text NOT NULL,
  `english` text NOT NULL,
  `word_type` text NOT NULL,
  `priority` integer,
  PRIMARY KEY (hanja, reading, english),
  CONSTRAINT UC_HanjaReading UNIQUE (hanja,reading)
);