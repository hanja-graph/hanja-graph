import React from "react";
import Popup from "reactjs-popup";
import "reactjs-popup/dist/index.css";
import {
  getWordInAnyLanguage,
  getSiblings,
  getJapaneseSiblingsForCharacter,
  getChineseSiblingsForCharacter,
  getVietnameseSiblingsForCharacter,
  getHanjaReadingInfo,
  StudyMode,
  Word,
} from "../data/CardDataProvider.js";
import { kHangulDisplay } from "../data/kHangul.js";

class CardViewProps {
  constructor(
    readonly hanjaHangul: string,
    // Study page only: instead of the grow-to-fit reveal button, the gloss
    // gets its own fixed-size answer region (see .study-answer) that always
    // occupies the same space, so revealing a card never moves the page.
    readonly studyLayout?: boolean,
    // Study page only: which review mode the card belongs to. Each mode
    // gets its own layout (see StudyMode); the word page omits it and
    // keeps the original card.
    readonly mode?: StudyMode
  ) {}
}

class SiblingViewProps {
  constructor(readonly word: Word) {}
}

class SiblingViewState {
  constructor(readonly revealed: boolean = false) {}
}

// The character popup is a flex column: a fixed "x" bar on top, with the
// character header and the sibling list scrolling in the body beneath it.
const contentStyle: React.CSSProperties = {
  height: "70vh",
  width: "100%",
  display: "flex",
  flexDirection: "column",
  overflow: "hidden",
  padding: 0,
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

class SiblingsViewProps {
  constructor(
    readonly siblings: Array<Word>,
    readonly hanja: string | null,
    readonly koreanHangul: string | null,
    readonly definition: string | null
  ) {}
}

class SiblingsViewState {
  constructor(readonly definitionOpen: boolean = false) {}
}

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

class SiblingsView extends React.Component<
  SiblingsViewProps,
  SiblingsViewState
> {
  constructor(props: SiblingsViewProps) {
    super(props);
    this.state = new SiblingsViewState();
  }

  render() {
    let rows = [];
    let i = 0;
    for (const elem of this.props.siblings) {
      rows.push(<SiblingView key={i} word={elem} />);
      i++;
    }
    // The header shows the character and its Korean reading without the
    // kHangul source codes. When the character has an English definition
    // the header is a button that pops the definition up on top of the
    // popup; without one it stays plain text.
    const character = this.props.hanja ?? "";
    const hangul =
      this.props.koreanHangul != null
        ? kHangulDisplay(this.props.koreanHangul)
        : "";
    const header = hangul !== "" ? `${character} / ${hangul}` : character;
    const hasDefinition =
      this.props.definition != null && this.props.definition !== "";
    const closeDefinition = () => this.setState({ definitionOpen: false });
    return (
      <div>
        <div>
          {hasDefinition ? (
            <button
              className="sibling-header-button"
              title="Show the English definition"
              onClick={() => this.setState({ definitionOpen: true })}
            >
              {header}
            </button>
          ) : (
            header
          )}
        </div>
        <div>{rows}</div>
        {this.state.definitionOpen && hasDefinition && (
          /* The definition pops up over the character popup. It is fixed
             to the viewport (the popup content carries no transform, so
             `fixed` escapes it) and sits above the popup's own overlay;
             tapping its backdrop or the "✕" dismisses it. */
          <div className="sibling-definition-overlay" onClick={closeDefinition}>
            <div
              className="sibling-definition-card"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="sibling-definition-bar">
                <button
                  className="sibling-definition-close"
                  title="Close definition"
                  onClick={closeDefinition}
                >
                  ✕
                </button>
              </div>
              <div className="sibling-definition-text">
                {this.props.definition}
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }
}

class CardViewState {
  englishVisible: boolean = false;
  word: Word | undefined = undefined;
  siblings: Array<SiblingsViewProps> = [];
  // Index of the character popup that is open — only one modal popup can
  // be open at a time. The popups are controlled so their "✕" button can
  // close them programmatically.
  popupOpenIndex: number | null = null;
  // Forward mode only: whether the word's reading (e.g. "한자/漢字") is
  // shown in place of the "?" toggle button.
  readingVisible: boolean = false;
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
        // Decks can mix Korean, Japanese, Chinese, and Vietnamese words, so
        // resolve the language from the word key rather than assuming Korean.
        const word = await getWordInAnyLanguage(props.hanjaHangul);
        if (!word || !stillCurrent()) {
          return;
        }
        // Phase 1: render the buttons immediately. Each character's sibling
        // and definition data loads in the background and replaces its
        // placeholder in place, so the card never blocks on the slow lookups.
        const usesHeadword =
          word.isJapanese || word.isChinese || word.isVietnamese;
        const chars =
          usesHeadword && word.hanja != null
            ? Array.from(word.hanja)
            : Array.from(word.hangul);
        this.setState({
          word: word,
          siblings: chars.map(() => ({
            siblings: [],
            hanja: null,
            koreanHangul: null,
            definition: null,
          })),
          englishVisible: false,
          popupOpenIndex: null,
          readingVisible: false,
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
        if (word.isChinese || word.isVietnamese) {
          // Chinese and Vietnamese words are stored under their headword;
          // the card iterates the headword characters. A few heads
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
            const [siblings, readingInfo] = await Promise.all([
              word.isChinese
                ? getChineseSiblingsForCharacter(ch)
                : getVietnameseSiblingsForCharacter(ch),
              getHanjaReadingInfo(ch),
            ]);
            if (!stillCurrent()) {
              return;
            }
            await fillCharacter(i, {
              siblings: siblings,
              hanja: ch,
              koreanHangul: readingInfo?.koreanHangul ?? null,
              definition: readingInfo?.definition ?? null,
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
            const [siblings, readingInfo] = await Promise.all([
              getJapaneseSiblingsForCharacter(kanjiChars[i]),
              getHanjaReadingInfo(kanjiChars[i]),
            ]);
            if (!stillCurrent()) {
              return;
            }
            await fillCharacter(i, {
              siblings: siblings,
              hanja: kanjiChars[i],
              koreanHangul: readingInfo?.koreanHangul ?? null,
              definition: readingInfo?.definition ?? null,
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
            const [siblings, readingInfo] = await Promise.all([
              getSiblings(ch, word.hangul),
              getHanjaReadingInfo(ch),
            ]);
            if (!stillCurrent()) {
              return;
            }
            await fillCharacter(i, {
              siblings: siblings,
              hanja: ch,
              koreanHangul: readingInfo?.koreanHangul ?? null,
              definition: readingInfo?.definition ?? null,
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
  toggleReading() {
    this.setState({
      ...this.state,
      readingVisible: !this.state.readingVisible,
    });
  }

  render() {
    // Forward mode (Aa->글): the gloss is always visible. A single button
    // toggles the word's reading in place: it shows "?" while hidden and
    // the Hangul/Hanja pair (e.g. "한자/漢字") while revealed; tapping it
    // again hides the reading. The 📖 corner button in StudyView remains
    // the only route to the full word view.
    if (this.props.mode === "forward") {
      const word = this.state.word;
      const reading =
        word != null && word.hanja != null && word.hanja !== ""
          ? `${word.hangul}/${word.hanja}`
          : word?.hangul ?? "";
      const label =
        this.state.readingVisible && reading !== "" ? reading : "?";
      return (
        <div>
          <div className="study-answer revealed">
            {word?.english ?? ""}
          </div>
          <div>
            <button
              className="study-reading-toggle"
              title={
                this.state.readingVisible
                  ? "Hide the reading"
                  : "Show the reading"
              }
              onClick={this.toggleReading.bind(this)}
            >
              {label}
            </button>
          </div>
        </div>
      );
    }
    const rows = [];
    let extra = "";
    if (this.state.word) {
      // Japanese, Chinese and Vietnamese cards display one button per
      // headword character (the reading is shown in the popup, not
      // per-character); Korean cards display the hangul syllables. A word
      // with no headword falls back to per-reading characters.
      const usesHeadword =
        this.state.word.isJapanese ||
        this.state.word.isChinese ||
        this.state.word.isVietnamese;
      const chars =
        usesHeadword && this.state.word.hanja != null
          ? Array.from(this.state.word.hanja)
          : Array.from(this.state.word.hangul);
      // Characters mode (漢字): Korean cards label their buttons with the
      // Hanja instead of the hangul reading, falling back to the hangul
      // syllable where the word has no Hanja at that position.
      const hanjaChars =
        this.props.mode === "characters" &&
        !usesHeadword &&
        this.state.word.hanja != null
          ? Array.from(this.state.word.hanja)
          : null;
      const displayChars =
        hanjaChars != null
          ? chars.map((ch, i) =>
              i < hanjaChars.length ? hanjaChars[i] : ch
            )
          : chars;
      for (let i = 0; i < displayChars.length; i++) {
        if (i < this.state.siblings.length) {
          if (this.state.siblings[i].hanja == null) {
            rows.push(
              <button key={i} disabled={true}>
                {displayChars[i]}
              </button>
            );
          } else {
            rows.push(
              <Popup
                trigger={<button>{displayChars[i]}</button>}
                position="right top"
                key={i}
                modal
                open={this.state.popupOpenIndex === i}
                onOpen={() => this.setState({ popupOpenIndex: i })}
                onClose={() => this.setState({ popupOpenIndex: null })}
                contentStyle={contentStyle}
              >
                <div className="sibling-popup">
                  <div className="sibling-popup-bar">
                    <button
                      className="sibling-popup-close"
                      title="Close"
                      onClick={() => this.setState({ popupOpenIndex: null })}
                    >
                      ✕
                    </button>
                  </div>
                  <div className="sibling-popup-body">
                    <SiblingsView
                      siblings={this.state.siblings[i].siblings}
                      hanja={this.state.siblings[i].hanja}
                      koreanHangul={this.state.siblings[i].koreanHangul}
                      definition={this.state.siblings[i].definition}
                    />
                  </div>
                </div>
              </Popup>
            );
          }
        } else {
          extra = extra + displayChars[i];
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
