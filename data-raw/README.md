# data-raw — dictionary data sources & generator scripts

Raw downloads of open dictionary data, kept for cross-checking and future
re-ingestion. The **generator scripts and this README are checked into
version control** (see the negation rules in `.gitignore`) so the pipeline
can be re-run; the large raw downloads themselves are not.

## Conventions

- Every generator runs with its **own subdirectory as the working
  directory** and uses relative paths:
  `cd data-raw/<source> && python3 <script>`.
  The one exception is `inject_word_list_source.py`, which runs from the
  repository root.
- Generators write their seeds into `src/assets/sources/<source>/` and
  **self-validate** by re-reading the output and checking every schema
  constraint; they exit non-zero on any failure.
- Generated seeds are committed; the raw inputs are not.
- `data-raw/tudien` and `data-raw/wiktextract` reach into sibling
  directories (`../cedict/`, `../../Unihan/`, `../../src/...`) — run them
  from their own directory as documented, not from elsewhere.

## nikl-stdict/ — 표준국어대사전 (Standard Korean Dictionary, NIKL)

- Source: https://github.com/spellcheck-ko/korean-dict-nikl (88 XML shards, ~662 MB)
- Original data: National Institute of Korean Language (국립국어원), stdict.korean.go.kr
- License: CC BY-SA 2.0 KR (attribution + share-alike)
- Snapshot: `lastBuildDate 20260605` per shard headers
- `extract_hanja.py` parses all shards and emits **one Sino-Korean (한자어)
  entry per line** to `sinokorean.jsonl`:
  - 436,578 total entries; **236,543 Sino-Korean, all with hanja**
  - fields: `word` (homograph suffix stripped), `headword` (raw, e.g. `엄정01`),
    `hanja`, `word_type`, `word_unit`, `pos`, `definitions` (Korean)
  - Note: NIKL has no English glosses; this file is the authoritative
    hanja↔hangul mapping and Korean definitions.
- Re-run: `python3 extract_hanja.py > sinokorean.jsonl` (~2 min)
- `update.py` extracts a freshly downloaded NIKL zip into the numbered
  shard files (`python3 update.py <file.zip>`).

## ko-wiktionary/ — Korean Wiktionary (wiktextract)

- Source: https://kaikki.org/kowiktionary/rawdata.html
  (`raw-wiktextract-data.jsonl.gz`, 27 MB, dump dated 2026-11-01)
- License: CC BY-SA (Wiktionary)
- `extract_wiktionary.py` emits Korean entries whose etymology text contains
  `한자 …` to `kowiktionary-hanja.jsonl`:
  - **25,385 entries** with a hanja etymology (of ~109,392 Korean entries;
    a looser count including `etymology_links` without text is ~49,000)
  - fields: `word`, `hanja`, `pos`, `glosses` (Korean), `romanizations`
- Re-run: `python3 extract_wiktionary.py > kowiktionary-hanja.jsonl`

## krdict/ — 한국어기초사전 (Basic Korean Dictionary, NIKL)

- Source: full offline download from https://krdict.korean.go.kr/download/downloadPopup
  (11 XML shards, ~387 MB uncompressed; zip kept at repo root, gitignored)
- Snapshot: `creationDate 2026/12/19`
- License: CC BY-SA 2.0 KR
- `extract_krdict.py` parses all shards to `krdict.jsonl`:
  - **56,555 entries; 36,151 with hanja; 54,870 with English glosses**
  - fields: `id`, `word`, `hanja` (origin field), `pos`, `level`
    (초급/중급/고급), `word_unit`, `korean_definitions`,
    `english` (list of {lemma, definition} per sense)
  - This is the source with **English glosses + hanja + hangul** —
    the direct cross-check/replacement candidate for Kengdic's word_list.
- `generate_word_list_sql.py` converts `krdict.jsonl` to
  `src/assets/sources/krdict/word_list.sql` (aggregates glosses, demotes
  non-CJK origins to hanja-NULL, self-validates against the schema).
- `generate_example_sentences_sql.py` converts `krdict.jsonl` to
  `src/assets/sources/krdict/korean_example_sentences.sql` (up to 3
  examples per headword, ranked 0..2).
- Re-run: `python3 extract_krdict.py > krdict.jsonl`, then either
  generator above.

## openjlpt/ — OpenJLPT (JLPT vocabulary list)

- Source: https://github.com/evanclan/OpenJLPT (`vocab-n5.json` …
  `vocab-n1.json`, downloaded December 30, 2026)
- License: CC BY-SA 4.0
- `generate_japanese_word_list_sql.py` converts the JSON vocabularies to a
  single seed file, `src/assets/sources/openjlpt/japanese_word_list.sql`:
  - **7,808 rows** (6,653 with kanji, 1,155 kana-only, 11 word_type
    unspecified)
  - `hanja` = surface word if it contains kanji, else NULL; `reading` = the
    curated reading (kana-only words keep their surface form verbatim);
    `english` = curated meanings first, then all sense glosses, `"; "`-joined;
    `word_type` = sorted top-level `pos` codes
- `generate_japanese_example_sentences_sql.py` converts the same JSON
  vocabularies to `src/assets/sources/openjlpt/japanese_example_sentences.sql`:
  - **13,839 rows** over 7,275 keys (max 2 examples per word in the current
    dataset; the cap is 3, ranks 0..2)
  - sentences come from each entry's `examples[].ja` verbatim (the
    `furigana` field carries `{会|あ}` markup and is never used)
  - `hanja` = surface word if it contains kanji, else NULL; NULL-hanja keys
    are de-duplicated in Python (SQLite treats NULLs as distinct in
    PRIMARY KEYs)
- Re-run: `cd data-raw/openjlpt && python3 generate_japanese_word_list_sql.py`
  (and/or the example-sentences generator).

## jmdict/ — JMdict/EDRDG (Japanese–English dictionary)

- Source: http://www.edrdg.org/jmdict/ (JMdict_e.xml, downloaded December 30,
  2026)
- License: CC BY-SA 4.0, copyright James William BREEN & EDRDG
- `generate_japanese_word_list_sql.py` regex-parses the XML (ElementTree
  chokes on the internal DTD entities), filters to priority-marked entries
  (`ichi1`/`news1`/`spec1`/`spec2`/`gai1` in `<ke_pri>`/`<re_pri>`), and emits
  `src/assets/sources/jmdict/japanese_word_list.sql`:
  - 219,587 entries → **22,685 common** → 38,120 (keb, reb) pairs →
    **38,048 rows** (72 duplicate pairs merged; 6,895 kana-only; no
    unspecified word_type)
  - `hanja` = `<keb>` text or NULL; `reading` = `<reb>` verbatim; `english`
    = all `<gloss>` values (regardless of `g_type`), de-duplicated in order;
    `word_type` = union of `<pos>` entity names
- Re-run: `cd data-raw/jmdict && python3 generate_japanese_word_list_sql.py`

## cedict/ — CC-CEDICT (Chinese–English dictionary)

- Source: https://www.mdbg.net/chinese/dictionary (`cedict_ts.u8`,
  downloaded with the word-list work; `cedict.txt.gz` is the original gzip)
- License: CC BY-SA 4.0
- `generate_chinese_word_list_sql.py` emits
  `src/assets/sources/cedict/chinese_word_list.sql` (**202,599 rows**):
  each entry is stored twice (traditional + simplified head) so either
  script is searchable; pinyin goes into `reading`; `word_type` is the empty
  string (CC-CEDICT has no POS field) and `priority` is NULL.
- `generate_simplified_chinese_map.py` emits
  `src/data/simplifiedChineseMap.ts` + `src/data/simplifiedChineseOverrides.ts`
  (traditional ↔ simplified character map, most-frequent candidate wins;
  script-ambiguous chars are dropped).
- `check_simplified_roundtrip.py` verifies that char-by-char conversion of
  each stored traditional head equals the stored simplified head.
- Re-run: `cd data-raw/cedict && python3 generate_chinese_word_list_sql.py`
  (then the map generator; the round-trip check is read-only).

## opencc/ — OpenCC kanji variant data

- Source: https://github.com/BYVoid/OpenCC (`JPShinjitaiCharacters.txt`)
- License: Apache-2.0
- `generate_kanji_variant_map.py` emits `src/data/kanjiVariantMap.ts`
  (shinjitai → traditional pairs; CardDataProvider builds a bidirectional
  lookup so cross-language search matches in both directions).
- Re-run: `cd data-raw/opencc && python3 generate_kanji_variant_map.py`

## tudien/ — tudien TrungViet (Vietnamese dictionary)

- Source: https://www.tudien.info/ (`tv-small.tab.bz2`; a plain TSV despite
  the extension), CC0
- `generate_vietnamese_word_list_sql.py` emits
  `src/assets/sources/tudien/vietnamese_word_list.sql` (**138,479 rows**):
  pure-hanja headwords only; Hán Việt readings taken from the dictionary's
  explicit `<b>` spans, else reconstructed by concatenating per-character
  Unihan `kVietnamese` readings, else empty; English gloss joined in from
  CC-CEDICT.
- Cross-directory inputs: `../cedict/cedict_ts.u8` (gloss join) and
  `../../Unihan/Unihan_Readings.txt` (reading fallback) — run from this
  directory so the relative paths resolve.
- Re-run: `cd data-raw/tudien && python3 generate_vietnamese_word_list_sql.py`

## wiktextract/ — Wiktionary extracts (Chinese & Vietnamese examples)

- Source: https://kaikki.org/dictionary/ (`zh-extract.jsonl.gz`,
  `vi-extract.jsonl.gz`), CC BY-SA 4.0 (Wiktionary)
- Both dumps are **multilingual**: generators must filter records on
  `lang_code` (`zh` / `vi`) and skip `redirect` records.
- `generate_chinese_example_sentences_sql.py` emits
  `src/assets/sources/wiktextract/chinese_example_sentences.sql`
  (**93,131 rows** over 44,199 (hanja, reading) keys):
  - wiktextract examples join on the HEADWORD (the `word` field), then fan
    out to every (hanja, reading) pair the shipped cedict word list knows;
  - Tatoeba cmn sentences fill heads wiktextract did not cover (matched
    via 1..6-char substring enumeration);
  - script filter: drop kana-containing and latin-only sentences, keep
    CJK-only and CJK+Latin; at most 3 examples per pair (ranks 0..2).
- `generate_vietnamese_example_sentences_sql.py` emits
  `src/assets/sources/wiktextract/vietnamese_example_sentences.sql`
  (**28,180 rows** over 12,877 keys):
  - wiktextract `word` (the Latin-script Hán Việt surface form) joins
    against the shipped tudien word list's `reading` column, then fans out
    to every (hanja, reading) pair (4,112 readings have >1 hanja);
  - Tatoeba vie sentences fill uncovered readings; NO script filter
    (Vietnamese is legitimately Latin-script);
  - word-list rows with an empty reading (~30k) cannot be joined and get
    no examples — expected, not an error.
- Re-run: `cd data-raw/wiktextract && python3 generate_chinese_example_sentences_sql.py`
  (and/or the Vietnamese generator).

## tatoeba/ — Tatoeba sentence corpora (data only)

- Source: https://tatoeba.org/ (`cmn_sentences.tsv.bz2`,
  `vie_sentences.tsv.bz2`; TSV of `id<TAB>lang<TAB>text`)
- License: CC BY 2.0 / CDAs for the corpus
- No generator of its own — consumed by the wiktextract example-sentence
  generators above as the gap-filling source.

## unihan/ — Unicode Unihan database

- Source: https://unicode.org/Public/UCD/latest/ucd/Unihan.zip
  (`Unihan.zip` at repo root; the extracted copy lives in `Unihan/`,
  both gitignored)
- License: Unicode License
- `generate_hanja_readings.py` emits
  `src/assets/sources/unihan/hanja_readings.sql` (codepoints with at least
  one of kHangul / kJapaneseOn / kJapaneseKun / kMandarin / kVietnamese /
  kDefinition).
- Re-run: `python3 data-raw/unihan/generate_hanja_readings.py` (from the
  repository root; reads `Unihan/Unihan_Readings.txt` relative to it).

## inject_word_list_source.py — one-off seed migration (repo root)

Mechanically injected the `source` column into the bravender/kengdic/
wiktionary `word_list.sql` seeds (which predate the multi-source schema
change and have no raw-data regenerators). Kept for historical reference;
the krdict/openjlpt/jmdict seeds are regenerated by their own generators
and are not touched by this script.

## Verified finding (2026-12-29)

NIKL agrees with ko-wiktionary on 엄정/嚴正:

- 엄정01 (嚴正): "엄격하고 바름" / "날카롭고 공정함"
- 엄정02 (嚴淨): separate word, different hanja

⇒ The app's Kengdic entry `('嚴正','엄정','roundness','unspecified')` is
incorrect; "roundness" belongs to a different word (likely 圓滿/원만).