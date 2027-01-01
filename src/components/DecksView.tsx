import React from "react";
import "reactjs-popup/dist/index.css";
import { Link } from "react-router-dom";
import {
  Deck,
  getDecks,
  STUDY_MODES,
  StudyMode,
} from "../data/CardDataProvider.js";

// Short labels for the deck menu's mode links (see StudyMode). The
// forward/backward labels drop their arrow and target script — on a
// phone screen the extra glyphs were what tipped the row over — so
// they read simply as the script being tested.
const MODE_LABELS: Record<StudyMode, string> = {
  forward: "Aa",
  backward: "글",
  characters: "漢字",
  practice: "練習",
};

class DecksViewProps {
  constructor() {}
}

class DecksViewState {
  decks: Array<Deck> | undefined = undefined;
}

export default class DecksView extends React.Component<
  DecksViewProps,
  DecksViewState
> {
  constructor(props: DecksViewProps) {
    super(props);
    this.state = new DecksViewState();
  }

  componentDidMount() {
    const queryData = async () => {
      try {
        const decks = await getDecks();
        if (decks) {
          this.setState({
            decks: decks,
          });
        }
      } catch (err) {}
    };
    queryData();
  }

  render() {
    if (this.state.decks === undefined) {
      return <div>Loading</div>;
    }
    return (
      <div>
        <h2>Decks</h2>
        {/* One row per deck: the deck name, one chip per review mode
            (each linking straight into that mode's session), and an
            edit glyph pinned to the right. A flex list rather than a
            table: the gaps between chips give the row breathing room
            and make each mode a comfortably-sized tap target. */}
        <ul className="deck-list">
          {this.state.decks.map((deck) => (
            <li className="deck-row" key={deck.name}>
              <span className="deck-name">{deck.name}</span>
              {STUDY_MODES.map((mode) => (
                <Link
                  className="deck-mode"
                  key={mode}
                  to={`/study/${deck.name}/${mode}`}
                >
                  {MODE_LABELS[mode]}
                </Link>
              ))}
              <Link
                className="deck-edit"
                to={`/editDeck/${deck.name}`}
                title="Edit deck"
              >
                ✏️
              </Link>
            </li>
          ))}
        </ul>
      </div>
    );
  }
}