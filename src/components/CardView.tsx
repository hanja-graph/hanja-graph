import React from "react";
import { Link } from "react-router-dom";
import Popup from "reactjs-popup";
import "reactjs-popup/dist/index.css";
import {
  getWordInAnyLanguage,
  getSiblings,
  getKoreanSiblingsForCharacter,
  getJapaneseSiblingsForCharacter,
  getChineseSiblingsForCharacter,
  getEnglishDefinitionForHanja,
  Word,
} from "../data/CardDataProvider.js";

class CardViewProps {
  constructor(
    readonly hanjaHangul: string,
    // Study page only: instead of the grow-to-fit reveal button, the gloss
    // gets its own fixed-size answer region (see .study-answer) that always
    // occupies the same space, so revealing a card never moves the page.
    readonly studyLayout?: boolean
  ) {}
}

class SiblingViewProps {
  constructor(readonly word: Word) {}
}

class SiblingViewState {
  constructor(readonly revealed: boolean = false) {}
}

const contentStyle = {
  height: "70vh",
  width: "100%",
  overflow: "auto",
};

class SiblingView extends React.Component<SiblingViewProps, SiblingViewState> {
  constructor(props: SiblingViewProps) {
    super(props);
    this.state = { revealed: false };
  }

  toggleActive() {
    this.setState({ revealed: !this.state.revealed });
  }

  render() {
    return (
      <div>
        <button onClick={this.toggleActive.bind(this)}>
          {this.props.word.hangul}
        </button>
        {this.state.revealed ? this.props.word.english : ""}
      </div>
    );
  }
}

/**
 * Siblings of one character from the *other* language's dictionary, shown
 * beneath the same-language section. A Chinese card can carry a section for
 * each of the two other languages; Korean and Japanese cards carry one.
 */
interface CrossSiblingsSection {
  readonly language: "jp" | "kr";
  readonly siblings: Array<Word>;
}

class SiblingsViewProps {
  constructor(
    readonly siblings: Array<Word>,
    readonly hanja: string | null,
    readonly englishMeaning: string,
    readonly crossSections: Array<CrossSiblingsSection>
  ) {}
}

const crossLanguageLabel = (language: "jp" | "kr"): string =>
  language === "jp" ? "Japanese" : "Korean";

/**
 * True for CJK ideographs — the codepoint blocks the sibling lookups accept.
 * A few CC-CEDICT heads are not CJK at all (e.g. "110", "3C"); those
 * characters get a disabled button instead of a sibling lookup.
 */
const isCJKCharacter = (ch: string): boolean => {
  const cp = ch.codePointAt(0)!;
  return (
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0x4e00 && cp <= 0x9fff) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0x20000 && cp <= 0x2a6df)
  );
};

class SiblingsView extends React.Component<SiblingsViewProps, any> {
  constructor(props: SiblingsViewProps) {
    super(props);
  }

  render() {
    let rows = [];
    let i = 0;
    for (const elem of this.props.siblings) {
      rows.push(<SiblingView key={i} word={elem} />);
      i++;
    }
    return (
      <div>
        <div>
          {this.props.hanja} / {this.props.englishMeaning}{" "}
        </div>
        <div>{rows}</div>
        {this.props.crossSections.map((section, si) =>
          section.siblings.length > 0 ? (
            <div key={si}>
              <p>
                {crossLanguageLabel(section.language)} words sharing{" "}
                {this.props.hanja}:
              </p>
              <ul>
                {section.siblings.map((sibling, i) => (
                  <li key={i}>
                    <Link
                      to={`/word/${section.language}/${sibling.hanjaHangul}`}
                    >
                      {sibling.hanja ?? ""} {sibling.hangul}
                    </Link>
                    {" — "}
                    {sibling.english}
                  </li>
                ))}
              </ul>
            </div>
          ) : null
        )}
      </div>
    );
  }
}

class CardViewState {
  englishVisible: boolean = false;
  word: Word | undefined = undefined;
  siblings: Array<SiblingsViewProps> = [];
}

export default class CardView extends React.Component<
  CardViewProps,
  CardViewState
> {
  // Guards background state updates: the component may unmount, or the
  // displayed card may change, while sibling data is still loading.
  private mounted = true;
  private loadCounter = 0;

  constructor(props: CardViewProps) {
    super(props);
    this.state = new CardViewState();
  }

  componentDidMount() {
    this.updateView(this.props);
  }

  componentWillUnmount() {
    this.mounted = false;
  }

  componentDidUpdate(prevProps: CardViewProps) {
    if (prevProps.hanjaHangul == this.props.hanjaHangul) {
      return;
    }
    this.updateView(this.props);
  }

  updateView(props: CardViewProps) {
    const loadId = ++this.loadCounter;
    const stillCurrent = (): boolean =>
      this.mounted && this.loadCounter === loadId;
    const queryData = async () => {
      try {
        // Decks can mix Korean, Japanese, and Chinese words, so resolve the
        // language from the word key rather than assuming Korean.
        const word = await getWordInAnyLanguage(props.hanjaHangul);
        if (!word || !stillCurrent()) {
          return;
        }
        // Phase 1: render the buttons immediately. Each character's sibling
        // and definition data loads in the background and replaces its
        // placeholder in place, so the card never blocks on the slow lookups.
        const usesHeadword = word.isJapanese || word.isChinese;
        const chars =
          usesHeadword && word.hanja != null
            ? Array.from(word.hanja)
            : Array.from(word.hangul);
        this.setState({
          word: word,
          siblings: chars.map(() => ({
            siblings: [],
            hanja: null,
            englishMeaning: "",
            crossSections: [],
          })),
          englishVisible: false,
        });
        const fillCharacter = async (
          index: number,
          data: SiblingsViewProps
        ) => {
          if (!stillCurrent()) {
            return;
          }
          this.setState((state) => {
            const siblings = state.siblings.slice();
            siblings[index] = data;
            return { siblings };
          });
        };
        if (word.isChinese) {
          // Chinese words are stored under both traditional and simplified
          // heads; the card iterates the headword characters. A few heads
          // are not CJK at all (e.g. "110", "3C") — those characters keep
          // their disabled placeholder instead of a sibling lookup.
          const head = word.hanja;
          if (head == null) {
            return;
          }
          const headChars = Array.from(head);
          for (let i = 0; i < headChars.length; i++) {
            const ch = headChars[i];
            if (!isCJKCharacter(ch)) {
              continue;
            }
            const [
              siblings,
              englishMeaning,
              koreanSiblings,
              japaneseSiblings,
            ] = await Promise.all([
              getChineseSiblingsForCharacter(ch),
              getEnglishDefinitionForHanja(ch),
              getKoreanSiblingsForCharacter(ch),
              getJapaneseSiblingsForCharacter(ch),
            ]);
            if (!stillCurrent()) {
              return;
            }
            await fillCharacter(i, {
              siblings: siblings,
              hanja: ch,
              englishMeaning: englishMeaning ? englishMeaning : "",
              crossSections: [
                { language: "kr", siblings: koreanSiblings },
                { language: "jp", siblings: japaneseSiblings },
              ],
            });
          }
        } else if (word.isJapanese) {
          // Japanese words are keyed on kanji, not on the kana reading:
          // the reading does not line up character-for-character with the
          // kanji, so iterate the kanji themselves. A native-only word
          // (no kanji) keeps its disabled placeholders.
          const kanji = word.hanja;
          if (kanji == null) {
            return;
          }
          const kanjiChars = Array.from(kanji);
          for (let i = 0; i < kanjiChars.length; i++) {
            const [siblings, englishMeaning, koreanSiblings] =
              await Promise.all([
                getJapaneseSiblingsForCharacter(kanjiChars[i]),
                getEnglishDefinitionForHanja(kanjiChars[i]),
                getKoreanSiblingsForCharacter(kanjiChars[i]),
              ]);
            if (!stillCurrent()) {
              return;
            }
            await fillCharacter(i, {
              siblings: siblings,
              hanja: kanjiChars[i],
              englishMeaning: englishMeaning ? englishMeaning : "",
              crossSections: [{ language: "kr", siblings: koreanSiblings }],
            });
          }
        } else {
          const hanja = word.hanja;
          for (let i = 0; i < chars.length; i++) {
            // Hangul-only words (and any character without a matching hanja)
            // keep their disabled placeholder.
            const ch =
              hanja != null && i < hanja.length ? hanja[i] : null;
            if (ch == null) {
              continue;
            }
            const [siblings, englishMeaning, japaneseSiblings] =
              await Promise.all([
                getSiblings(ch, word.hangul),
                getEnglishDefinitionForHanja(ch),
                getJapaneseSiblingsForCharacter(ch),
              ]);
            if (!stillCurrent()) {
              return;
            }
            await fillCharacter(i, {
              siblings: siblings,
              hanja: ch,
              englishMeaning: englishMeaning ? englishMeaning : "",
              crossSections: [{ language: "jp", siblings: japaneseSiblings }],
            });
          }
        }
      } catch (err) {}
    };
    queryData();
  }

  toggleEnglish() {
    this.setState({
      ...this.state,
      englishVisible: !this.state.englishVisible,
    });
  }
  render() {
    const rows = [];
    let extra = "";
    if (this.state.word) {
      // Japanese and Chinese cards display one button per headword character
      // (the reading is shown in the popup, not per-character); Korean cards
      // display the hangul syllables. A word with no headword falls back to
      // per-reading characters.
      const usesHeadword =
        this.state.word.isJapanese || this.state.word.isChinese;
      const chars =
        usesHeadword && this.state.word.hanja != null
          ? Array.from(this.state.word.hanja)
          : Array.from(this.state.word.hangul);
      for (let i = 0; i < chars.length; i++) {
        if (i < this.state.siblings.length) {
          if (this.state.siblings[i].hanja == null) {
            rows.push(
              <button key={i} disabled={true}>
                {chars[i]}
              </button>
            );
          } else {
            rows.push(
              <Popup
                trigger={<button>{chars[i]}</button>}
                position="right top"
                key={i}
                modal
                contentStyle={contentStyle}
              >
                <div>
                  <SiblingsView
                    siblings={this.state.siblings[i].siblings}
                    hanja={this.state.siblings[i].hanja}
                    englishMeaning={this.state.siblings[i].englishMeaning}
                    crossSections={this.state.siblings[i].crossSections}
                  />
                </div>
              </Popup>
            );
          }
        } else {
          extra = extra + chars[i];
        }
      }
    }
    const gloss =
      this.state.englishVisible && this.state.word
        ? this.state.word.english
        : null;
    return (
      <div>
        {this.props.studyLayout ? (
          /* The answer region always occupies its fixed size, so toggling
             the reveal never moves anything on the page. It is a plain
             region rather than a button: a centered "?" while hidden, the
             gloss when revealed, and a tap anywhere in it toggles. */
          <div
            className={gloss == null ? "study-answer" : "study-answer revealed"}
            onClick={this.toggleEnglish.bind(this)}
          >
            {gloss ?? "?"}
          </div>
        ) : (
          <button onClick={this.toggleEnglish.bind(this)}>
            {gloss ?? "?"}
          </button>
        )}
        <div>
          {rows}
          {extra}
        </div>
      </div>
    );
  }
}
