import React from "react";

import {
  DeckReviewManifest,
  getReviewBatch,
  postReview,
} from "../data/CardDataProvider.js";
import CardView from "./CardView";

import { Rating, State, reviewCard } from "../scheduler/FSRS";

class StudyViewProps {
  constructor(readonly deckName: string) {}
}
export class StudyViewState {
  constructor(
    readonly deck: DeckReviewManifest,
    // Indices into deck.reviewState, in the order they should be shown.
    // Cards still in a learning/relearning step are re-queued until they
    // graduate to Review.
    readonly queue: Array<number>,
    // True once the initial review batch has loaded (or failed). Until then
    // the queue is empty, but that does NOT mean "nothing to review" — we
    // show a loading state instead of the misleading "finished" message.
    readonly loaded: boolean = false,
    readonly error?: string
  ) {}
}

export default class StudyView extends React.Component<
  StudyViewProps,
  StudyViewState
> {
  constructor(props: StudyViewProps) {
    super(props);
    this.state = new StudyViewState({ reviewState: [] }, []);
  }

  componentDidMount() {
    const queryData = async () => {
      try {
        const deck = await getReviewBatch(this.props.deckName);
        const queue = deck.reviewState.map((_, i) => i);
        this.setState({
          deck: deck,
          queue: queue,
          loaded: true,
        });
      } catch (err) {
        console.error("Failed to load review batch:", err);
        this.setState({ error: String(err), loaded: true });
      }
    };
    queryData();
  }

  onRate(rating: Rating) {
    const deck = this.state.deck;
    const queue = [...this.state.queue];
    const cardIdx = queue[0];
    const entry = deck.reviewState[cardIdx];
    const reviewed = reviewCard(rating, entry.cardReviewState);
    entry.cardReviewState = reviewed;
    // Update database with the new card state.
    postReview(entry.word.hanja, entry.word.hangul, reviewed);

    queue.shift();
    // Cards still in a learning/relearning step come back around within
    // this session; cards that graduated to Review are done for now.
    if (
      reviewed.state === State.Learning ||
      reviewed.state === State.Relearning
    ) {
      queue.push(cardIdx);
    }
    this.setState({
      ...this.state,
      deck: deck,
      queue: queue,
    });
  }

  render() {
    if (this.state.error) {
      return <div>Could not load reviews: {this.state.error}</div>;
    }
    if (!this.state.loaded) {
      return <div>Loading reviews…</div>;
    }
    if (this.state.queue.length == 0) {
      return <div>You have finished all reviews.</div>;
    }
    const entry = this.state.deck.reviewState[this.state.queue[0]];
    return (
      <div>
        <div>
          <CardView hanjaHangul={entry.word.hanjaHangul}></CardView>
        </div>
        <table className="buttons">
          <tbody>
            <tr>
              <td>
                <button onClick={this.onRate.bind(this, Rating.Again)}>
                  Again
                </button>
              </td>
            </tr>
            <tr>
              <td>
                <button onClick={this.onRate.bind(this, Rating.Hard)}>
                  Hard
                </button>
              </td>
            </tr>
            <tr>
              <td>
                <button onClick={this.onRate.bind(this, Rating.Good)}>
                  Good
                </button>
              </td>
            </tr>
            <tr>
              <td>
                <button onClick={this.onRate.bind(this, Rating.Easy)}>
                  Easy
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    );
  }
}