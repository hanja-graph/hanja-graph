import React from "react";
import { Link } from "react-router-dom";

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
    readonly error?: string,
    // True while the scratch pad (stylus drawing surface) is open below the
    // rating buttons. The pad is a per-session scratch space: it clears on
    // every rating, but stays open until the pen button is tapped again.
    readonly scratchpad: boolean = false
  ) {}
}

interface Point {
  readonly x: number;
  readonly y: number;
}

export default class StudyView extends React.Component<
  StudyViewProps,
  StudyViewState
> {
  private canvasRef = React.createRef<HTMLCanvasElement>();
  // Scratch pad content: one array of points per stroke, in CSS pixels
  // relative to the canvas. Kept outside React state — drawing does not
  // need a re-render, and the strokes only matter to the canvas itself.
  private strokes: Array<Array<Point>> = [];
  // The pointer currently drawing, if any. Extra simultaneous touches are
  // ignored so a stray finger cannot scribble over an in-progress stroke.
  private drawingPointerId: number | null = null;
  // True once this device has produced a single pen pointer event, i.e. a
  // stylus (e.g. Apple Pencil) is attached. From then on, finger touches
  // and mouse drags are stray contact and are ignored; on devices with no
  // stylus, finger/mouse input draws normally.
  private stylusSeen = false;
  private resizeObserver: ResizeObserver | null = null;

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

  componentDidUpdate(
    _prevProps: StudyViewProps,
    prevState: StudyViewState
  ) {
    if (!prevState.scratchpad && this.state.scratchpad) {
      // The canvas has just mounted: size its backing store to the display
      // and keep it in sync with container resizes (rotation, split view).
      this.resizeCanvas();
      if (typeof ResizeObserver !== "undefined" && this.canvasRef.current) {
        this.resizeObserver = new ResizeObserver(() => this.resizeCanvas());
        this.resizeObserver.observe(this.canvasRef.current);
      }
    }
  }

  componentWillUnmount() {
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
  }

  /**
   * Match the canvas backing store to its CSS size times the device pixel
   * ratio so strokes stay crisp, then repaint. Stroke coordinates are CSS
   * pixels; the context transform does the scaling.
   */
  private resizeCanvas() {
    const canvas = this.canvasRef.current;
    if (!canvas) {
      return;
    }
    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(rect.width * dpr));
    canvas.height = Math.max(1, Math.round(rect.height * dpr));
    const ctx = canvas.getContext("2d");
    ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.repaintStrokes();
  }

  /** The 2D context with stroke styling applied, or null if no canvas. */
  private canvasContext(): CanvasRenderingContext2D | null {
    const canvas = this.canvasRef.current;
    if (!canvas) {
      return null;
    }
    const ctx = canvas.getContext("2d");
    if (ctx) {
      // Strokes are drawn in the page text color so they read in both
      // light and dark schemes.
      ctx.strokeStyle = getComputedStyle(canvas).color;
      ctx.fillStyle = ctx.strokeStyle;
      ctx.lineWidth = 3;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
    }
    return ctx;
  }

  private repaintStrokes() {
    const canvas = this.canvasRef.current;
    const ctx = this.canvasContext();
    if (!canvas || !ctx) {
      return;
    }
    const rect = canvas.getBoundingClientRect();
    ctx.clearRect(0, 0, rect.width, rect.height);
    for (const stroke of this.strokes) {
      ctx.beginPath();
      for (let i = 0; i < stroke.length; i++) {
        const p = stroke[i];
        if (i === 0) {
          ctx.moveTo(p.x, p.y);
        } else {
          ctx.lineTo(p.x, p.y);
        }
      }
      ctx.stroke();
    }
  }

  private pointFromEvent(e: React.PointerEvent<HTMLCanvasElement>): Point {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  private onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType === "pen") {
      this.stylusSeen = true;
      // A pen contact always (re)starts a stroke. iOS Safari can delay or
      // drop the pointerup after a quick pencil lift, which would leave
      // drawingPointerId stuck and swallow the next stroke for a few
      // hundred ms; taking over means the previous stroke simply ends
      // where it stopped.
    } else if (this.stylusSeen) {
      // A stylus is attached to this device: finger touches and mouse
      // drags are stray contact (palms, rests), not drawing input.
      return;
    } else if (this.drawingPointerId !== null) {
      // Already a stroke in progress; ignore extra fingers.
      return;
    }
    e.preventDefault();
    // Capture keeps the stroke going even if the pointer briefly leaves the
    // canvas. Not fatal if capture fails (e.g. the pointer is already gone).
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    this.drawingPointerId = e.pointerId;
    const p = this.pointFromEvent(e);
    this.strokes.push([p]);
    // Drop a dot so a quick tap still leaves a mark.
    const ctx = this.canvasContext();
    if (ctx) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, ctx.lineWidth / 2, 0, Math.PI * 2);
      ctx.fill();
    }
  };

  private onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (this.drawingPointerId !== e.pointerId) {
      return;
    }
    const stroke = this.strokes[this.strokes.length - 1];
    const p = this.pointFromEvent(e);
    const last = stroke[stroke.length - 1];
    const ctx = this.canvasContext();
    if (ctx) {
      ctx.beginPath();
      ctx.moveTo(last.x, last.y);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
    }
    stroke.push(p);
  };

  private onPointerEnd = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (this.drawingPointerId === e.pointerId) {
      this.drawingPointerId = null;
    }
  };

  private clearScratchpad() {
    this.strokes = [];
    this.repaintStrokes();
  }

  private toggleScratchpad() {
    this.setState({ scratchpad: !this.state.scratchpad });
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

    // The scratch pad is a per-card scratch space: it clears when a rating
    // is selected and the next card comes up. Repaint immediately, since
    // the pad stays open across ratings and would otherwise keep showing
    // the previous card's ink.
    this.clearScratchpad();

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
    const scratchpad = this.state.scratchpad;
    return (
      <div className="study-root">
        {/* Corner controls: the word-info link and the pen toggle live
            together in the upper-right corner and never move between the
            two layouts. */}
        <div className="study-corner">
          <Link
            className="study-word-link"
            title="Word info"
            to={`/word/${entry.word.lang}/${entry.word.hanjaHangul}`}
          >
            📖
          </Link>
          <button
            className="study-pen"
            title={scratchpad ? "Close the scratch pad" : "Open the scratch pad"}
            onClick={this.toggleScratchpad.bind(this)}
          >
            🖊️
          </button>
        </div>
        <div className="study-card-area">
          <CardView hanjaHangul={entry.word.hanjaHangul}></CardView>
        </div>
        <div className={scratchpad ? "study-ratings scratchpad" : "study-ratings"}>
          <button className="again" onClick={this.onRate.bind(this, Rating.Again)}>
            Again
          </button>
          <button className="hard" onClick={this.onRate.bind(this, Rating.Hard)}>
            Hard
          </button>
          <button className="good" onClick={this.onRate.bind(this, Rating.Good)}>
            Good
          </button>
          <button className="easy" onClick={this.onRate.bind(this, Rating.Easy)}>
            Easy
          </button>
        </div>
        {scratchpad ? (
          <div className="study-canvas-wrap">
            <canvas
              className="study-canvas"
              ref={this.canvasRef}
              onPointerDown={this.onPointerDown}
              onPointerMove={this.onPointerMove}
              onPointerUp={this.onPointerEnd}
              onPointerCancel={this.onPointerEnd}
              onLostPointerCapture={this.onPointerEnd}
            />
            <button
              className="study-eraser"
              title="Clear the scratch pad"
              onClick={this.clearScratchpad.bind(this)}
            >
              🧽
            </button>
          </div>
        ) : null}
      </div>
    );
  }
}