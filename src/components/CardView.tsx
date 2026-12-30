import React from "react";
import { Link } from "react-router-dom";
import Popup from "reactjs-popup";
import "reactjs-popup/dist/index.css";
import {
  getWordInAnyLanguage,
  getSiblings,
  getKoreanSiblingsForCharacter,
  getJapaneseSiblingsForCharacter,
  getEnglishDefinitionForHanja,
  Word,
} from "../data/CardDataProvider.js";

class CardViewProps {
  constructor(readonly hanjaHangul: string) {}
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

class SiblingsViewProps {
  constructor(
    readonly siblings: Array<Word>,
    readonly hanja: string | null,
    readonly englishMeaning: string,
    readonly crossSiblings: Array<Word>,
    readonly crossLanguage: "jp" | "kr"
  ) {}
}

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
        {this.props.crossSiblings.length > 0 && (
          <div>
            <p>
              {this.props.crossLanguage === "jp" ? "Japanese" : "Korean"}{" "}
              words sharing {this.props.hanja}:
            </p>
            <ul>
              {this.props.crossSiblings.map((sibling, i) => (
                <li key={i}>
                  <Link
                    to={`/word/${this.props.crossLanguage}/${sibling.hanjaHangul}`}
                  >
                    {sibling.hanja ?? ""} {sibling.hangul}
                  </Link>
                  {" — "}
                  {sibling.english}
                </li>
              ))}
            </ul>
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
}

export default class CardView extends React.Component<
  CardViewProps,
  CardViewState
> {
  constructor(props: CardViewProps) {
    super(props);
    this.state = new CardViewState();
  }

  componentDidMount() {
    this.updateView(this.props);
  }

  componentDidUpdate(prevProps: CardViewProps) {
    if (prevProps.hanjaHangul == this.props.hanjaHangul) {
      return;
    }
    this.updateView(this.props);
  }

  updateView(props: CardViewProps) {
    const queryData = async () => {
      try {
        // Decks can mix Korean and Japanese words, so resolve the language
        // from the word key rather than assuming Korean.
        const word = await getWordInAnyLanguage(props.hanjaHangul);
        if (word) {
          const siblingsLists: Array<SiblingsViewProps> = [];
          if (word.isJapanese) {
            // Japanese words are keyed on kanji, not on the kana reading:
            // the reading does not line up character-for-character with the
            // kanji, so iterate the kanji themselves. A native-only word
            // (no kanji) gets one disabled section per kana character.
            const kanji = word.hanja;
            if (kanji == null) {
              for (let i = 0; i < word.hangul.length; i++) {
                siblingsLists.push({
                  siblings: [],
                  hanja: null,
                  englishMeaning: "",
                  crossSiblings: [],
                  crossLanguage: "kr",
                });
              }
            } else {
              for (let i = 0; i < kanji.length; i++) {
                const [siblings, englishMeaning, koreanSiblings] =
                  await Promise.all([
                    getJapaneseSiblingsForCharacter(kanji[i]),
                    getEnglishDefinitionForHanja(kanji[i]),
                    getKoreanSiblingsForCharacter(kanji[i]),
                  ]);
                siblingsLists.push({
                  siblings: siblings,
                  hanja: kanji[i],
                  englishMeaning: englishMeaning ? englishMeaning : "",
                  crossSiblings: koreanSiblings,
                  crossLanguage: "kr",
                });
              }
            }
          } else {
            for (let i = 0; i < word.hangul.length; i++) {
              const hanja = word.hanja;
              if (hanja == null) {
                siblingsLists.push({
                  siblings: [],
                  hanja: null,
                  englishMeaning: "",
                  crossSiblings: [],
                  crossLanguage: "jp",
                });
              } else {
                const [siblings, englishMeaning, japaneseSiblings] =
                  await Promise.all([
                    getSiblings(hanja[i], word.hangul),
                    getEnglishDefinitionForHanja(hanja[i]),
                    getJapaneseSiblingsForCharacter(hanja[i]),
                  ]);
                siblingsLists.push({
                  siblings: siblings,
                  hanja: hanja[i],
                  englishMeaning: englishMeaning ? englishMeaning : "",
                  crossSiblings: japaneseSiblings,
                  crossLanguage: "jp",
                });
              }
            }
          }
          this.setState({
            word: word,
            siblings: siblingsLists,
            englishVisible: false,
          });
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
      // Japanese cards display one button per kanji (the reading is shown in
      // the popup, not per-character); Korean cards display the hangul
      // syllables. A word with no kanji falls back to per-kana characters.
      const chars = this.state.word.isJapanese
        ? this.state.word.hanja != null
          ? Array.from(this.state.word.hanja)
          : Array.from(this.state.word.hangul)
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
                    crossSiblings={this.state.siblings[i].crossSiblings}
                    crossLanguage={this.state.siblings[i].crossLanguage}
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
    return (
      <div>
        <button onClick={this.toggleEnglish.bind(this)}>
          {this.state.englishVisible && this.state.word
            ? this.state.word.english
            : "?"}
        </button>
        <div>
          {rows}
          {extra}
        </div>
      </div>
    );
  }
}
