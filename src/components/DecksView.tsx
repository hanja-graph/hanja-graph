import React from "react";
import "reactjs-popup/dist/index.css";
import { Link } from "react-router-dom";
import {
  Deck,
  getDecks,
  STUDY_MODES,
  StudyMode,
} from "../data/CardDataProvider.js";

// Short labels for the deck menu's mode columns (see StudyMode). The
// arrow is a single Unicode glyph so the labels stay compact enough to
// fit a phone screen without wrapping or overflow.
const MODE_LABELS: Record<StudyMode, string> = {
  forward: "Aa→글",
  backward: "글→Aa",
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
        {/* One row per deck: the deck name, one column per review mode
            (each linking straight into that mode's session), and an
            edit glyph in the last column. No header row — the mode
            labels themselves live in the cells and the layout is
            obvious enough without one. */}
        <table className="word-table deck-table">
          <tbody>
            {this.state.decks.map((deck) => (
              <tr key={deck.name}>
                <td>{deck.name}</td>
                {STUDY_MODES.map((mode) => (
                  <td key={mode}>
                    <Link to={`/study/${deck.name}/${mode}`}>
                      {MODE_LABELS[mode]}
                    </Link>
                  </td>
                ))}
                <td>
                  <Link to={`/editDeck/${deck.name}`} title="Edit deck">
                    ✏️
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
}