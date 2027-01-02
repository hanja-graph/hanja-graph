import { ReactNode, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import Popup from "reactjs-popup";
import "reactjs-popup/dist/index.css";
import {
  getWord,
  getJapaneseWord,
  getChineseWord,
  getVietnameseWord,
  getExampleSentences,
  getJapaneseExampleSentences,
  getChineseExampleSentences,
  getVietnameseExampleSentences,
  getEnabledLanguages,
  getHanjaReadingInfo,
  HanjaReadingInfo,
  getSiblings,
  getJapaneseSiblings,
  getChineseSiblings,
  getVietnameseSiblings,
  getJapaneseSiblingsForCharacter,
  getKoreanSiblingsForCharacter,
  getChineseSiblingsForCharacter,
  getCrossLanguageCognates,
  addCardToDeck,
  getDecks,
  getDefaultDeckName,
  setDefaultDeckName,
  isCardInAnyDeck,
  DEFAULT_DECK_NAME,
  DEFAULT_ENABLED_LANGUAGES,
  Word,
  WordLanguage,
} from "../data/CardDataProvider";
import { romajiListToKana } from "../data/romajiToKana";
import {
  parseKHangul,
  KHANGUL_SOURCE_CODE_DESCRIPTIONS,
} from "../data/kHangul";
import { simplifiedChineseFor } from "../data/simplifiedChineseOverrides";

/**
 * Dictionary-style page for a single word. Unlike the card view (a study
 * aid that hides information behind interactions), this view shows
 * everything the database knows about the word: the word itself, its
 * reading, its english gloss, a per-character breakdown from
 * `hanja_readings` (Korean hangul, Japanese on/kun readings, Chinese
 * Mandarin, Vietnamese, English definition), and sibling words sharing a
 * character.
 *
 * `lang` selects the dictionary: "kr" looks the word up in `word_list`
 * (Korean), "jp" in `japanese_word_list` (Japanese), "cn" in
 * `chinese_word_list` (Chinese, CC-CEDICT), "vn" in
 * `vietnamese_word_list` (Vietnamese, tudien). `word` is the word's
 * `hanjaHangul` key (hanja + reading, or the reading alone for native-only
 * words).
 *
 * Per character, the page lists siblings from BOTH dictionaries: the
 * same-language dictionary the word came from, plus the other language's
 * dictionary (cross-script variant expansion so e.g. Korean 韓/國 reaches
 * Japanese 韓国). The word's cross-language cognate (its twin written with
 * the same hanja in the other script, e.g. 韓国 for 한국) are surfaced as a
 * row on the definition table itself — one row per other language — so they
 * never have to be dug out of the sibling lists. Nothing is hidden on this
 * view.
 */

interface CharacterDetail {
  readonly character: string;
  readonly info: HanjaReadingInfo | undefined;
  readonly siblings: Array<Word>;
  readonly crossSiblings: Array<Word>;
  readonly crossLang: WordLanguage;
}

interface WordViewProps {
  readonly lang: WordLanguage;
  readonly word: string;
  /**
   * When set, the view is being shown as an overlay (e.g. above the study
   * card) rather than a full page: the "back to search" link in the
   * not-found branch is replaced by a close action, and the embedding
   * page renders its own close button.
   */
  readonly onClose?: () => void;
}

/** English name of a language, for prose and labels. */
const languageName = (lang: WordLanguage): string =>
  lang === "jp"
    ? "Japanese"
    : lang === "cn"
      ? "Chinese"
      : lang === "vn"
        ? "Vietnamese"
        : "Korean";

/** CJK-language name shown on the 言語 row. */
const languageHanzi = (lang: WordLanguage): string =>
  lang === "jp" ? "日本" : lang === "cn" ? "中文" : lang === "vn" ? "越南" : "韓";

/** How many sibling words are shown before the list collapses. */
const SIBLINGS_COLLAPSED_COUNT = 3;

/**
 * Renders a list of sibling words sharing a character. Only the first few
 * entries are shown at first; a "more" button expands the list to the rest
 * (and "less" collapses it again). Sibling lists can run to hundreds of
 * entries, so this keeps the page scannable.
 */
function SiblingList(props: {
  siblings: Array<Word>;
  lang: WordLanguage;
}) {
  const [expanded, setExpanded] = useState(false);
  const visible = expanded
    ? props.siblings
    : props.siblings.slice(0, SIBLINGS_COLLAPSED_COUNT);
  const hidden = props.siblings.length - visible.length;
  return (
    <div>
      <ul>
        {visible.map((sibling, i) => (
          <li key={i}>
            <Link to={`/word/${props.lang}/${sibling.hanjaHangul}`}>
              {sibling.hanja ?? ""} {sibling.hangul}
            </Link>
            {" — "}
            {sibling.english}
          </li>
        ))}
      </ul>
      {hidden > 0 && (
        <button className="more-button" onClick={() => setExpanded(!expanded)}>
          {expanded ? "less" : `more (${hidden})`}
        </button>
      )}
    </div>
  );
}

/** One english gloss bullet: the gloss text plus the sources carrying it. */
interface GlossBullet {
  readonly english: string;
  readonly sources: Array<string>;
}

/**
 * Builds the english gloss bullet list for the 英語 row: each unique gloss
 * as its own bullet with the sources that carry it. Glosses with identical
 * english text are collapsed into one bullet; order follows source priority.
 *
 * Sources are cited as numbered references — the component numbers them by
 * order of first appearance and maps the numbers back to source names in a
 * small footnote list at the bottom of the page.
 */
function buildGlossBullets(word: Word): Array<GlossBullet> {
  const glosses = word.glosses;
  const bullets: Array<GlossBullet> = [];
  if (glosses && glosses.length > 0) {
    for (const gloss of glosses) {
      const group = bullets.find((b) => b.english === gloss.english);
      if (group) {
        group.sources.push(gloss.source);
      } else {
        bullets.push({ english: gloss.english, sources: [gloss.source] });
      }
    }
  } else {
    bullets.push({ english: word.english, sources: [] });
  }
  return bullets;
}

/**
 * The 標準 cell: the Korean reading(s) recorded in Unihan `kHangul` for one
 * character, each followed by a compact badge of its source codes. The codes
 * say which Korean character list the reading comes from; clicking or tapping
 * a badge opens a popup explaining what each code character means.
 */
function KHangulCell(props: { koreanHangul: string }) {
  const readings = parseKHangul(props.koreanHangul);
  return (
    <span className="khangul-cell">
      {readings.map((reading, i) => (
        <span key={i} className="khangul-reading">
          {reading.hangul}
          {reading.codes.length > 0 && (
            <Popup
              trigger={
                <button className="khangul-code" type="button">
                  {reading.codes}
                </button>
              }
              position="right top"
              contentStyle={{ width: "max-content", maxWidth: "24em" }}
            >
              <div className="khangul-code-popup">
                <p className="khangul-code-popup-heading">
                  Unihan kHangul source codes
                </p>
                <ul className="khangul-code-list">
                  {Array.from(reading.codes).map((code) => (
                    <li key={code}>
                      <span className="khangul-code-char">{code}</span>{" "}
                      {KHANGUL_SOURCE_CODE_DESCRIPTIONS[code]}
                    </li>
                  ))}
                </ul>
              </div>
            </Popup>
          )}
        </span>
      ))}
    </span>
  );
}

/**
 * Returns the sentence with exact occurrences of the headword wrapped in
 * <u>, so the word the examples illustrate stands out. v1 matches the
 * headword verbatim — no inflected forms or script variants — so a
 * sentence that doesn't contain it renders unchanged.
 */
function withUnderlinedHeadword(sentence: string, headword: string): ReactNode {
  if (headword === "") {
    return sentence;
  }
  const parts: Array<ReactNode> = [];
  let rest = sentence;
  let index = rest.indexOf(headword);
  let partIndex = 0;
  while (index !== -1) {
    if (index > 0) {
      parts.push(rest.slice(0, index));
    }
    parts.push(<u key={partIndex++}>{headword}</u>);
    rest = rest.slice(index + headword.length);
    index = rest.indexOf(headword);
  }
  if (rest !== "") {
    parts.push(rest);
  }
  return parts;
}

export default function WordView(props: WordViewProps) {
  const [word, setWord] = useState<Word | undefined>(undefined);
  const [cognates, setCognates] = useState<Array<Word>>([]);
  const [characters, setCharacters] = useState<Array<CharacterDetail>>([]);
  const [exampleSentences, setExampleSentences] = useState<Array<string>>([]);
  const [enabledLanguages, setEnabledLanguages] = useState<Array<WordLanguage>>([
    ...DEFAULT_ENABLED_LANGUAGES,
  ]);
  const [loading, setLoading] = useState(true);
  const [inAnyDeck, setInAnyDeck] = useState(false);
  const [deckNames, setDeckNames] = useState<Array<string>>([]);
  const [defaultDeck, setDefaultDeck] = useState(DEFAULT_DECK_NAME);
  const [deckMenuOpen, setDeckMenuOpen] = useState(false);
  const [newDeckOpen, setNewDeckOpen] = useState(false);
  const [newDeckName, setNewDeckName] = useState("");
  const [deckError, setDeckError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setWord(undefined);
    setCognates([]);
    setCharacters([]);
    setExampleSentences([]);
    setEnabledLanguages([...DEFAULT_ENABLED_LANGUAGES]);
    setInAnyDeck(false);
    setDeckMenuOpen(false);
    setNewDeckOpen(false);
    setNewDeckName("");
    setDeckError(null);
    // Second stage: the sibling words. Each character needs two
    // dictionary-wide searches (same language plus the cross-language
    // dictionary) — the most expensive queries on this page — so they are
    // held back until everything else is on screen, then fill in
    // per-character as each pair arrives.
    const loadSiblings = async (found: Word) => {
      for (const character of Array.from(found.hanja ?? "")) {
        try {
          const [siblings, crossSiblings] = await Promise.all([
            props.lang === "jp"
              ? getJapaneseSiblings(character, found.reading ?? found.hangul)
              : props.lang === "cn"
                ? getChineseSiblings(character, found.reading ?? found.hangul)
                : props.lang === "vn"
                  ? getVietnameseSiblings(
                      character,
                      found.reading ?? found.hangul
                    )
                  : getSiblings(character, found.hangul),
            // Chinese words cross over to the Korean dictionary (the app's
            // primary language); Korean and Japanese cross over to each
            // other.
            props.lang === "kr"
              ? getJapaneseSiblingsForCharacter(character)
              : getKoreanSiblingsForCharacter(character),
          ]);
          if (cancelled) {
            return;
          }
          setCharacters((prev) =>
            prev.map((detail) =>
              detail.character === character
                ? {
                    ...detail,
                    siblings: siblings,
                    crossSiblings: crossSiblings,
                  }
                : detail
            )
          );
        } catch (err) {
          console.error(
            "WordView: failed to load siblings for",
            character,
            err
          );
        }
      }
    };

    const load = async () => {
      try {
        const found =
          props.lang === "jp"
            ? await getJapaneseWord(props.word)
            : props.lang === "cn"
              ? await getChineseWord(props.word)
              : props.lang === "vn"
                ? await getVietnameseWord(props.word)
                : await getWord(props.word);
        if (cancelled) {
          return;
        }
        setWord(found);
        if (found && found.hanja !== null) {
          // First stage: the cheap reads — per-character reading info and
          // the cross-language cognate — so the page renders immediately.
          const [infos, cognateWords] = await Promise.all([
            Promise.all(
              Array.from(found.hanja).map((character) =>
                getHanjaReadingInfo(character)
              )
            ),
            getCrossLanguageCognates(props.lang, found.hanja),
          ]);
          if (cancelled) {
            return;
          }
          setCognates(cognateWords);
          setCharacters(
            Array.from(found.hanja).map((character, index) => ({
              character: character,
              info: infos[index],
              // Siblings start empty and fill in during the second stage.
              siblings: [],
              crossSiblings: [],
              crossLang: props.lang === "kr" ? "jp" : "kr",
            }))
          );
          // The sibling queries run in the background and do not block the
          // page render.
          loadSiblings(found);
        }
        if (found) {
          // Deck state for the heading controls: whether the card already
          // lives in any deck, the full deck list, and the current default
          // deck. All three are independent reads. Example sentences are a
          // fourth independent read, keyed on the headword: hangul for
          // Korean, the hanjaHangul key (hanja + reading) for the others.
          // The enabled languages are a fifth read, which gates the
          // per-character reading rows below.
          const [inDeck, deckList, defaultDeckName, sentences, enabled] =
            await Promise.all([
              isCardInAnyDeck(found.hanja, found.hangul),
              getDecks(),
              getDefaultDeckName(),
              props.lang === "kr"
                ? getExampleSentences(found.hangul)
                : props.lang === "jp"
                  ? getJapaneseExampleSentences(found.hanjaHangul)
                  : props.lang === "cn"
                    ? getChineseExampleSentences(found.hanjaHangul)
                    : getVietnameseExampleSentences(found.hanjaHangul),
              getEnabledLanguages(),
            ]);
          if (cancelled) {
            return;
          }
          setInAnyDeck(inDeck);
          setDeckNames(deckList.map((deck) => deck.name));
          setDefaultDeck(defaultDeckName);
          setExampleSentences(sentences);
          setEnabledLanguages(enabled);
        }
      } catch (err) {
        console.error("WordView: failed to load word", err);
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [props.lang, props.word]);

  if (loading) {
    return <div>{"Loading..."}</div>;
  }
  if (!word) {
    return (
      <div>
        <p>
          No {languageName(props.lang)} word found for {props.word}.
        </p>
        {props.onClose ? (
          <button onClick={props.onClose}>Close</button>
        ) : (
          <Link to="/search">Back to search</Link>
        )}
      </div>
    );
  }

  const reading =
    word.isJapanese || word.isVietnamese ? word.reading : word.hangul;

  // The surface form the example sentences illustrate, underlined inside
  // each sentence: the lemma for Korean, the kanji surface (or the kana
  // reading for native-only words) for Japanese, the headword for Chinese,
  // and the Hán-Việt reading for Vietnamese — Vietnamese sentences are
  // written in the latin script.
  const exampleHeadword = word.isJapanese
    ? (word.hanja ?? word.reading ?? "")
    : word.isChinese
      ? (word.hanja ?? "")
      : word.isVietnamese
        ? (word.reading ?? "")
        : word.hangul;

  // Per-character reading rows for a language the user has disabled in
  // Settings are hidden. Korean can never be disabled, so its row always
  // shows.
  const showJapaneseReadings = enabledLanguages.includes("jp");
  const showChineseReadings = enabledLanguages.includes("cn");
  const showVietnameseReadings = enabledLanguages.includes("vn");

  // Chinese headwords are stored in both scripts (traditional and
  // simplified), so a traditional headword has a simplified twin that is its
  // own word page. When the headword differs from its simplified form, show
  // the simplified form as a row on the definition table, linked to that
  // twin page. `simplifiedChineseFor` consults the headword-keyed override
  // table first (the character map is wrong for a minority of headwords) and
  // falls back to the character map; it returns null for headwords with no
  // distinct simplified form. Simplified headwords pass through unchanged, so
  // they show no row.
  const simplified =
    word.isChinese && word.hanja !== null
      ? simplifiedChineseFor(word.hanja)
      : null;

  // The cognates are surfaced as rows on the definition table above, so they
  // are excluded from the per-character sibling lists to avoid showing the
  // same words twice on one page.
  const crossSiblingsWithoutCognates = (detail: CharacterDetail) =>
    detail.crossSiblings.filter(
      (sibling) =>
        !cognates.some(
          (cognate) => sibling.hanjaHangul === cognate.hanjaHangul
        )
    );

  const glossBullets = buildGlossBullets(word);
  // Number each unique source once, in order of first appearance. The 英語
  // row cites sources as (1, 2, 3); a small footnote list at the bottom of
  // the page maps the numbers back to source names.
  const sourceNames: Array<string> = [];
  for (const bullet of glossBullets) {
    for (const source of bullet.sources) {
      if (!sourceNames.includes(source)) {
        sourceNames.push(source);
      }
    }
  }

  // Adds the word to `name`, creating the deck as a side effect if the name
  // is new (decks are just distinct names in the tags table). Returns false
  // (and records `deckError`) if the add failed, so a failed add never looks
  // like a silently empty deck.
  const addWordToDeck = async (name: string) => {
    try {
      await addCardToDeck(name, word.hanja, word.hangul);
      setInAnyDeck(true);
      setDeckError(null);
      return true;
    } catch (err) {
      console.error("Failed to add word to deck:", err);
      setDeckError(err instanceof Error ? err.message : String(err));
      return false;
    }
  };

  // The stacked-card button: one tap files the word under the default deck.
  const pressDeckButton = () => {
    addWordToDeck(defaultDeck);
  };

  // Picking a deck from the menu files the word under it and makes it the
  // new default deck.
  const pickDeck = async (name: string) => {
    setDeckMenuOpen(false);
    if (!(await addWordToDeck(name))) {
      return;
    }
    await setDefaultDeckName(name);
    setDefaultDeck(name);
  };

  const cancelNewDeck = () => {
    setNewDeckOpen(false);
    setNewDeckName("");
  };

  // The green "+" of the new-deck dialog: creates the deck, files the word
  // under it, and makes it the new default.
  const createNewDeck = async () => {
    const name = newDeckName.trim();
    if (name.length === 0) {
      return;
    }
    setNewDeckOpen(false);
    setNewDeckName("");
    if (!(await addWordToDeck(name))) {
      return;
    }
    await setDefaultDeckName(name);
    setDefaultDeck(name);
    setDeckNames((prev) => (prev.includes(name) ? prev : [...prev, name]));
  };

  return (
    <div>
      <div className="word-heading">
        <h2>
          {word.hanja ?? ""}
          {word.hanja !== null && reading ? " " : ""}
          {reading ?? ""}
        </h2>
        {/* Japanese, Chinese and Vietnamese words duplicate their reading
            (kana / pinyin / Hán-Việt) into `hangul`, so the same deck flow
            works for all four languages; the card view resolves the language
            from the word key. The stacked-card button adds the word to the
            default deck (solid green once the word is in any deck); the
            triple-dot button opens the deck menu, where a deck can be picked
            (making it the new default) or a new deck created. */}
        <div className="deck-controls">
          <button
            className="deck-stack-button"
            type="button"
            title={`Add to deck "${defaultDeck}"`}
            onClick={pressDeckButton}
          >
            <span
              className={
                "deck-stack-icon" + (inAnyDeck ? " deck-stack-icon-filled" : "")
              }
            />
          </button>
          <button
            className="deck-menu-button"
            type="button"
            title="Choose a deck"
            onClick={() => setDeckMenuOpen((open) => !open)}
          >
            ⋯
          </button>
          {deckMenuOpen && (
            <>
              {/* Full-screen layer that closes the menu on an outside tap. */}
              <div
                className="deck-menu-scrim"
                onClick={() => setDeckMenuOpen(false)}
              />
              <div className="deck-menu">
                <button
                  className="deck-menu-new"
                  type="button"
                  title="New deck"
                  onClick={() => {
                    setDeckMenuOpen(false);
                    setNewDeckOpen(true);
                  }}
                >
                  +
                </button>
                {deckNames.map((name) => (
                  <button
                    key={name}
                    className="deck-menu-item"
                    type="button"
                    onClick={() => pickDeck(name)}
                  >
                    {name}
                  </button>
                ))}
              </div>
            </>
          )}
          {newDeckOpen && (
            <div className="new-deck-scrim" onClick={cancelNewDeck}>
              <div
                className="new-deck-dialog"
                onClick={(e) => e.stopPropagation()}
              >
                <input
                  type="text"
                  value={newDeckName}
                  placeholder="new deck name"
                  autoFocus
                  onChange={(e) => setNewDeckName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      createNewDeck();
                    }
                  }}
                />
                <div className="new-deck-buttons">
                  <button
                    className="new-deck-confirm"
                    type="button"
                    disabled={newDeckName.trim().length === 0}
                    onClick={createNewDeck}
                  >
                    +
                  </button>
                  <button
                    className="new-deck-cancel"
                    type="button"
                    onClick={cancelNewDeck}
                  >
                    x
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
      {deckError !== null && (
        <div className="deck-error">Could not add to deck: {deckError}</div>
      )}
      <table className="dict-table">
        <tbody>
          <tr>
            <td className="label">言語</td>
            <td>{languageHanzi(props.lang)}</td>
          </tr>
          {word.hanja !== null && (
            <tr>
              <td className="label">漢字</td>
              <td>{word.hanja}</td>
            </tr>
          )}
          {simplified !== null && simplified !== word.hanja && (
            <tr>
              <td className="label">簡體字</td>
              <td>
                <Link to={`/word/cn/${simplified}${word.hangul}`}>
                  {simplified}
                </Link>
              </td>
            </tr>
          )}
          <tr>
            <td className="label">
              {word.isJapanese
                ? "よみ"
                : word.isChinese
                  ? "拼音"
                  : word.isVietnamese
                    ? "漢越"
                    : "한글"}
            </td>
            <td>{reading}</td>
          </tr>
          {cognates.map((cognate) => (
            <tr key={cognate.lang}>
              <td className="label">同根語 ({languageHanzi(cognate.lang)})</td>
              <td>
                <Link to={`/word/${cognate.lang}/${cognate.hanjaHangul}`}>
                  {cognate.hanja ?? ""}{" "}
                  {cognate.isJapanese || cognate.isVietnamese
                    ? cognate.reading
                    : cognate.hangul}{" "}
                  —{" "}
                  {cognate.english}
                </Link>
              </td>
            </tr>
          ))}
          <tr>
            <td className="label">英語</td>
            <td>
              <ul>
                {glossBullets.map((bullet, index) => (
                  <li key={`${bullet.english}-${index}`}>
                    {bullet.english}
                    {bullet.sources.length > 0
                      ? ` (${bullet.sources
                          .map((source) => sourceNames.indexOf(source) + 1)
                          .join(", ")})`
                      : ""}
                  </li>
                ))}
              </ul>
            </td>
          </tr>
          {/* Note: `priority` is deliberately not displayed. It is an internal
              commonness score used to rank search results; it has no meaning
              for a reader looking a word up in the dictionary. */}
        </tbody>
      </table>

      {/* Example sentences from the dictionary example corpora. They fill
          in after the definition table, so the page is useful even before
          this lookup returns. The headword is underlined inside each
          sentence so the word being illustrated stands out. */}
      {exampleSentences.length > 0 && (
        <div className="example-sentences">
          <h4>Examples</h4>
          <ol>
            {exampleSentences.map((sentence, index) => (
              <li key={index}>
                {withUnderlinedHeadword(sentence, exampleHeadword)}
              </li>
            ))}
          </ol>
        </div>
      )}

      {characters.length > 0 && (
        <div>
          {characters.map((detail) => (
            <div key={detail.character}>
              <h4>{detail.character}</h4>
              <table className="dict-table">
                <tbody>
                  {detail.info?.koreanHangul && (
                    <tr>
                      <td className="label">標準</td>
                      <td>
                        <KHangulCell
                          koreanHangul={detail.info.koreanHangul}
                        />
                      </td>
                    </tr>
                  )}
                  {showJapaneseReadings && detail.info?.japaneseOn && (
                    <tr>
                      <td className="label">音読み</td>
                      <td>{romajiListToKana(detail.info.japaneseOn, true)}</td>
                    </tr>
                  )}
                  {showJapaneseReadings && detail.info?.japaneseKun && (
                    <tr>
                      <td className="label">訓読み</td>
                      <td>{romajiListToKana(detail.info.japaneseKun, false)}</td>
                    </tr>
                  )}
                  {showChineseReadings && detail.info?.chineseMandarin && (
                    <tr>
                      <td className="label">漢語</td>
                      <td>{detail.info.chineseMandarin}</td>
                    </tr>
                  )}
                  {showVietnameseReadings && detail.info?.vietnamese && (
                    <tr>
                      <td className="label">漢越</td>
                      <td>{detail.info.vietnamese}</td>
                    </tr>
                  )}
                  {detail.info?.definition && (
                    <tr>
                      <td className="label">定義</td>
                      <td>{detail.info.definition}</td>
                    </tr>
                  )}
                </tbody>
              </table>
              {detail.siblings.length > 0 && (
                <div>
                  <p>
                    {languageName(props.lang)} words sharing{" "}
                    {detail.character}:
                  </p>
                  <SiblingList siblings={detail.siblings} lang={props.lang} />
                </div>
              )}
              {crossSiblingsWithoutCognates(detail).length > 0 && (
                <div>
                  <p>
                    {languageName(detail.crossLang)} words sharing{" "}
                    {detail.character}:
                  </p>
                  <SiblingList
                    siblings={crossSiblingsWithoutCognates(detail)}
                    lang={detail.crossLang}
                  />
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Footnotes for the numbered source citations in the 英語 row. */}
      {sourceNames.length > 0 && (
        <div className="footnotes">
          <p className="footnotes-heading">出典</p>
          <ol>
            {sourceNames.map((source) => (
              <li key={source}>{source}</li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}