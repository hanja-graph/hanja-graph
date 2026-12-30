CREATE TABLE `word_list` (
  `hanja` text,
  `hangul` text NOT NULL,
  `english` text NOT NULL,
  `word_type` text NOT NULL,
  `source` text NOT NULL,
  PRIMARY KEY (source, hanja, hangul, english),
  CONSTRAINT CHK_HanjasHangulLength CHECK (LENGTH(hanja) = LENGTH(hangul) OR hanja IS NULL),
  CONSTRAINT UC_HanjaHangul UNIQUE (source,hanja,hangul)
);
