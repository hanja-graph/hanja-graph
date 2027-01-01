import React from "react";

import {
  DeckReviewManifest,
  DEFAULT_DESIRED_RETENTION,
  getDesiredRetention,
  getPracticeTextInput,
  getReviewBatch,
  getScratchpadOpen,
  postReview,
  setPracticeTextInput,
  setScratchpadOpen,
  StudyMode,
} from "../data/CardDataProvider.js";
import CardView from "./CardView";
import WordView from "./WordView";

import {
  FSRSParameters,
  Rating,
  State,
  defaultParameters,
  reviewCard,
} from "../scheduler/FSRS";

class StudyViewProps {
  constructor(
    readonly deckName: string,
    // Which review mode this session runs; each mode keeps its own
    // schedule (see StudyMode).
    readonly mode: StudyMode
  ) {}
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
    // Whether it starts open is a global setting (see getScratchpadOpen).
    readonly scratchpad: boolean = false,
    // True while the word-info view is shown as an overlay above the card.
    // The overlay keeps the study state (queue, scratch pad) alive instead
    // of navigating to a separate word page.
    readonly showWord: boolean = false,
    // Practice mode only: true while the input area is a text box instead
    // of the scratch pad. Like the scratch pad's open/closed flag it is a
    // global setting (see getPracticeTextInput).
    readonly practiceTextInput: boolean = false,
    // Practice mode only: the text box contents. Held in component state
    // (like the scratch pad's strokes) so switching between the two inputs
    // preserves both; it clears on every rating, like the pad.
    readonly practiceText: string = "",
    // The scheduler parameters used for ratings. Only the desired
    // retention differs from the reference defaults, and only because the
    // settings page exposes that knob (see getDesiredRetention).
    readonly fsrsParams: FSRSParameters = defaultParameters()
  ) {}
}

interface Point {
  readonly x: number;
  readonly y: number;
  // Pen pressure 0..1 when the contact reports it (Apple Pencil does);
  // null for finger/mouse contacts, which keep the fixed stroke width.
  readonly pressure: number | null;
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
  // timeStamp of the pointerdown that started the current stroke. iOS can
  // deliver a previous stroke's pointerup (or a trailing pointermove) after
  // the next stroke has begun, reusing the same pen pointerId; events
  // stamped before this one belong to the previous stroke and are ignored.
  private strokeStartStamp: number | null = null;
  private resizeObserver: ResizeObserver | null = null;
  // The canvas element that has been sized, observed and guarded. Keyed off
  // the element rather than the scratchpad flag because the two async loads
  // in componentDidMount (deck batch, scratchpad setting) can resolve in
  // either order: if the setting wins, the flag flips while the canvas is
  // not yet mounted, and the canvas must still be initialized when the deck
  // arrives and it appears.
  private sizedCanvas: HTMLCanvasElement | null = null;

  constructor(props: StudyViewProps) {
    super(props);
    this.state = new StudyViewState({ reviewState: [] }, []);
  }

  componentDidMount() {
    const queryData = async () => {
      try {
        const deck = await getReviewBatch(this.props.deckName, this.props.mode);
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
    // The scratch pad's open/closed state is a global setting, so it
    // survives review sessions and page loads.
    getScratchpadOpen()
      .then((open) => this.setState({ scratchpad: open }))
      .catch((err) => console.error("Failed to load scratch pad setting:", err));
    // Practice mode starts in whichever input (handwriting or text) was
    // last chosen; the choice is a global setting like the scratch pad's.
    if (this.props.mode === "practice") {
      getPracticeTextInput()
        .then((on) => this.setState({ practiceTextInput: on }))
        .catch((err) =>
          console.error("Failed to load practice input setting:", err)
        );
    }
    // The scheduler's desired retention is a global setting; ratings use
    // whatever the settings page last stored (the default 0.9 otherwise).
    getDesiredRetention()
      .then((retention) =>
        this.setState({
          fsrsParams: { ...defaultParameters(), desiredRetention: retention },
        })
      )
      .catch((err) =>
        console.error("Failed to load retention setting:", err)
      );
  }

  componentDidUpdate(
    _prevProps: StudyViewProps,
    _prevState: StudyViewState
  ) {
    const canvas = this.canvasRef.current;
    if (canvas && canvas !== this.sizedCanvas) {
      // A canvas has just mounted (or been replaced): size its backing
      // store to the display and keep it in sync with container resizes
      // (rotation, split view).
      this.sizedCanvas = canvas;
      this.resizeCanvas();
      if (typeof ResizeObserver !== "undefined") {
        this.resizeObserver?.disconnect();
        this.resizeObserver = new ResizeObserver(() => this.resizeCanvas());
        this.resizeObserver.observe(canvas);
      }
      this.attachTouchGuard(canvas);
    } else if (!canvas && this.sizedCanvas) {
      // The pad closed and its canvas unmounted: drop everything that was
      // wired to the old element.
      this.resizeObserver?.disconnect();
      this.resizeObserver = null;
      this.sizedCanvas = null;
      this.detachTouchGuard();
    }
  }

  componentWillUnmount() {
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.detachTouchGuard();
  }

  /**
   * iPadOS Scribble and the double-tap-to-zoom recognizer watch rapid pen
   * contacts at the system level and swallow every other stroke's pointer
   * events before the page ever sees them (WebKit bug 217430; the same
   * interception is described in WebKit bug 301405). A skipped stroke
   * dispatches no pointer events at all, so no amount of pointer-handler
   * logic can recover it.
   *
   * The documented workaround (mikepk.com/2020/10/iOS-safari-scribble-bug,
   * and independently Drauu, tldraw and Flutter web) is to claim the gesture
   * for the page by preventDefault()ing the canvas's touch events, which
   * stops the interception. React's root-level touch listeners are passive,
   * so these have to be native non-passive listeners.
   */
  private touchGuard = (e: TouchEvent) => {
    // Leave two-finger pinch alone; single-contact draws are what the
    // recognizers arm on.
    if (e.cancelable && e.touches.length < 2) {
      e.preventDefault();
    }
  };

  private guardedCanvas: HTMLCanvasElement | null = null;

  private attachTouchGuard(canvas: HTMLCanvasElement) {
    this.guardedCanvas = canvas;
    canvas.addEventListener("touchstart", this.touchGuard, { passive: false });
    canvas.addEventListener("touchmove", this.touchGuard, { passive: false });
    canvas.addEventListener("touchend", this.touchGuard, { passive: false });
  }

  private detachTouchGuard() {
    const canvas = this.guardedCanvas;
    if (!canvas) {
      return;
    }
    this.guardedCanvas = null;
    canvas.removeEventListener("touchstart", this.touchGuard);
    canvas.removeEventListener("touchmove", this.touchGuard);
    canvas.removeEventListener("touchend", this.touchGuard);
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

  /**
   * Stroke width in CSS pixels for a point. Apple Pencil reports pressure
   * 0..1 through the standard Pointer Events API, mapped here to a
   * light-to-heavy pen nib. Contacts without pressure (finger, mouse) keep
   * a fixed width.
   */
  private static readonly MIN_PEN_WIDTH = 1.25;
  private static readonly MAX_PEN_WIDTH = 10;
  private static readonly FIXED_WIDTH = 3;

  private widthForPressure(pressure: number | null): number {
    if (pressure === null) {
      return StudyView.FIXED_WIDTH;
    }
    return (
      StudyView.MIN_PEN_WIDTH +
      pressure * (StudyView.MAX_PEN_WIDTH - StudyView.MIN_PEN_WIDTH)
    );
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
      if (stroke.length === 1) {
        // A lone tap: draw the dot at its pressure width.
        const p = stroke[0];
        ctx.beginPath();
        ctx.arc(p.x, p.y, this.widthForPressure(p.pressure) / 2, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }
      // Width can vary within a stroke, so each segment is stroked on its
      // own with the average width of its two endpoints.
      for (let i = 1; i < stroke.length; i++) {
        const a = stroke[i - 1];
        const b = stroke[i];
        ctx.beginPath();
        ctx.lineWidth =
          (this.widthForPressure(a.pressure) + this.widthForPressure(b.pressure)) /
          2;
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
    }
  }

  /**
   * Pen pressure 0..1 for a point, or null for contacts that should keep
   * the fixed width. Only the stylus modulates width: a finger or mouse
   * reports a constant 0.5 (or 0) that would otherwise fatten or thin the
   * line for no benefit.
   */
  private pressureFor(e: { pointerType: string; pressure: number }): number | null {
    return e.pointerType === "pen" ? e.pressure : null;
  }

  private pointFromEvent(e: React.PointerEvent<HTMLCanvasElement>): Point {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      pressure: this.pressureFor(e),
    };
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
    this.strokeStartStamp = e.timeStamp;
    const p = this.pointFromEvent(e);
    this.strokes.push([p]);
    // Drop a dot so a quick tap still leaves a mark.
    const ctx = this.canvasContext();
    if (ctx) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, this.widthForPressure(p.pressure) / 2, 0, Math.PI * 2);
      ctx.fill();
    }
  };

  private onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (this.drawingPointerId !== e.pointerId) {
      return;
    }
    // iOS can deliver trailing moves from a *previous* stroke after the
    // next stroke has already started, with the same reused pen pointerId.
    // Events older than this stroke's start belong to that earlier stroke.
    if (this.strokeStartStamp !== null && e.timeStamp < this.strokeStartStamp) {
      return;
    }
    const stroke = this.strokes[this.strokes.length - 1];
    // getCoalescedEvents gives every intermediate sample iOS merged into
    // this event, so fast strokes stay smooth instead of being approximated
    // by a single jump. Older Safari lacks it; fall back to the event itself.
    const samples =
      typeof e.nativeEvent.getCoalescedEvents === "function"
        ? e.nativeEvent.getCoalescedEvents()
        : [];
    const rect = e.currentTarget.getBoundingClientRect();
    const ctx = this.canvasContext();
    const append = (
      clientX: number,
      clientY: number,
      pressure: number | null
    ) => {
      const last = stroke[stroke.length - 1];
      // Light smoothing: raw pen pressure jitters sample to sample, and a
      // jittering width is more noticeable than a jittering position.
      const smoothed =
        pressure !== null && last.pressure !== null
          ? last.pressure + 0.5 * (pressure - last.pressure)
          : pressure;
      const p: Point = {
        x: clientX - rect.left,
        y: clientY - rect.top,
        pressure: smoothed,
      };
      if (ctx) {
        ctx.beginPath();
        ctx.lineWidth =
          (this.widthForPressure(last.pressure) +
            this.widthForPressure(p.pressure)) /
          2;
        ctx.moveTo(last.x, last.y);
        ctx.lineTo(p.x, p.y);
        ctx.stroke();
      }
      stroke.push(p);
    };
    // Coalesced samples are delivered in chronological order and all
    // precede the dispatched event, which is the most recent sample.
    if (samples.length > 0) {
      for (const coalesced of samples) {
        append(
          coalesced.clientX,
          coalesced.clientY,
          this.pressureFor(coalesced)
        );
      }
    } else {
      append(e.clientX, e.clientY, this.pressureFor(e));
    }
  };

  private onPointerEnd = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (this.drawingPointerId !== e.pointerId) {
      return;
    }
    // A stale up/cancel from a previous stroke (iOS can deliver it after
    // the next stroke began, reusing the same pen pointerId) must not end
    // the in-progress stroke.
    if (this.strokeStartStamp !== null && e.timeStamp < this.strokeStartStamp) {
      return;
    }
    this.drawingPointerId = null;
    this.strokeStartStamp = null;
  };

  private clearScratchpad() {
    this.strokes = [];
    this.repaintStrokes();
  }

  private toggleScratchpad() {
    const open = !this.state.scratchpad;
    this.setState({ scratchpad: open });
    // Persist so the next session/page load starts the same way.
    setScratchpadOpen(open).catch((err) =>
      console.error("Failed to save scratch pad setting:", err)
    );
  }

  /**
   * Practice mode: switch the input area between the scratch pad
   * (handwriting) and the text box. Both contents survive the switch —
   * the strokes live outside React state and the text in this.state —
   * so switching back and forth preserves what was written.
   */
  private togglePracticeInput() {
    const on = !this.state.practiceTextInput;
    this.setState({ practiceTextInput: on });
    setPracticeTextInput(on).catch((err) =>
      console.error("Failed to save practice input setting:", err)
    );
  }

  private onPracticeTextChange(
    e: React.ChangeEvent<HTMLTextAreaElement>
  ) {
    this.setState({ practiceText: e.target.value });
  }

  /** The scratch pad drawing surface with its eraser button. */
  private canvasWrap() {
    return (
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
    );
  }

  private showWordView() {
    this.setState({ showWord: true });
  }

  private hideWordView() {
    this.setState({ showWord: false });
  }

  onRate(rating: Rating) {
    const deck = this.state.deck;
    const queue = [...this.state.queue];
    const cardIdx = queue[0];
    const entry = deck.reviewState[cardIdx];
    const reviewed = reviewCard(
      rating,
      entry.cardReviewState,
      this.state.fsrsParams
    );
    entry.cardReviewState = reviewed;
    // Update database with the new card state.
    postReview(entry.word.hanja, entry.word.hangul, reviewed, this.props.mode);

    // The scratch pad is a per-card scratch space: it clears when a rating
    // is selected and the next card comes up. Repaint immediately, since
    // the pad stays open across ratings and would otherwise keep showing
    // the previous card's ink. The practice text box clears the same way.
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
      // The word overlay describes the card being reviewed; close it so
      // it cannot show the previous card's info.
      showWord: false,
      // Practice mode's text box is per-card scratch space too.
      practiceText: "",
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
    const practice = this.props.mode === "practice";
    const practiceTextInput = this.state.practiceTextInput;
    return (
      <div className="study-root">
        {/* Corner controls: the word-info link and the pen toggle live
            together in the upper-right corner and never move between the
            two layouts. In practice mode the pen button switches the
            input area between handwriting and text input instead of
            opening/closing the pad. */}
        <div className="study-corner">
          <button
            className="study-word-link"
            title="Word info"
            onClick={this.showWordView.bind(this)}
          >
            📖
          </button>
          <button
            className="study-pen"
            title={
              practice
                ? practiceTextInput
                  ? "Switch to handwriting"
                  : "Switch to text input"
                : scratchpad
                ? "Close the scratch pad"
                : "Open the scratch pad"
            }
            onClick={
              practice
                ? this.togglePracticeInput.bind(this)
                : this.toggleScratchpad.bind(this)
            }
          >
            {practice && practiceTextInput ? "⌨️" : "🖊️"}
          </button>
        </div>
        <div
          className={
            scratchpad || practice ? "study-card-area scratchpad" : "study-card-area"
          }
        >
          <CardView
            hanjaHangul={entry.word.hanjaHangul}
            studyLayout
            mode={this.props.mode}
          ></CardView>
        </div>
        <div
          className={
            scratchpad || practice ? "study-ratings scratchpad" : "study-ratings"
          }
        >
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
        {practice ? (
          practiceTextInput ? (
            <div className="study-canvas-wrap">
              <textarea
                className="study-text-input"
                value={this.state.practiceText}
                onChange={this.onPracticeTextChange.bind(this)}
                placeholder="Type the word or sentence…"
                aria-label="Practice text input"
              />
            </div>
          ) : (
            this.canvasWrap()
          )
        ) : scratchpad ? (
          this.canvasWrap()
        ) : null}
        {this.state.showWord ? (
          /* The word view pops above the card instead of navigating away,
             so the review queue, scratch pad, and drawing setting survive
             it. It sits above every other layer on the page (the deck
             menus use z-index up to 20). */
          <div className="study-word-overlay">
            <div className="study-word-overlay-bar">
              <button
                className="study-word-overlay-close"
                title="Close word info"
                onClick={this.hideWordView.bind(this)}
              >
                ✕
              </button>
            </div>
            <div className="study-word-overlay-content">
              <WordView
                lang={entry.word.lang}
                word={entry.word.hanjaHangul}
                onClose={this.hideWordView.bind(this)}
              />
            </div>
          </div>
        ) : null}
      </div>
    );
  }
}