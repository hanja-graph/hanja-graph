import { useState, useEffect } from "react";
import {
  getCardsForDeck,
  DeckReviewManifest,
  removeCardFromDeck,
} from "../data/CardDataProvider";
import { useParams } from "react-router-dom";
import WordTable from "./WordTable";

const EMPTY_REVIEW_STATE = { reviewState: [] };

/**
 * The deck browser's remove control: a red trash can. Removing the card
 * reloads the page so the deck list, the study queue and the database's
 * cached state all resynchronize from a clean slate.
 */
function RemoveCardButton(props: {
  deckName: string | undefined;
  hanja: string | null;
  hangul: string;
}) {
  return (
    <button
      className="remove-card-button"
      title="Remove from deck"
      onClick={() => {
        if (props.deckName !== undefined) {
          removeCardFromDeck(props.deckName, props.hanja, props.hangul).then(
            (_) => {
              window.location.reload();
            }
          );
        }
      }}
      disabled={props.deckName === undefined}
    >
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M6 19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z" />
      </svg>
    </button>
  );
}

function DeckTable(props: {
  reviewManifest: DeckReviewManifest;
  deckName: string | undefined;
}) {
  return (
    <WordTable
      words={props.reviewManifest.reviewState.map((entry) => entry.word)}
      renderExtra={(word) => (
        <RemoveCardButton
          deckName={props.deckName}
          hanja={word.hanja}
          hangul={word.hangul}
        />
      )}
    />
  );
}

export default function DeckView() {
  const [tableData, setTableData] =
    useState<DeckReviewManifest>(EMPTY_REVIEW_STATE);
  const [loadError, setLoadError] = useState<string | null>(null);
  const { deckName } = useParams();
  useEffect(() => {
    if (deckName !== undefined && deckName.length > 0) {
      setLoadError(null);
      getCardsForDeck(deckName)
        .then((result) => {
          setTableData(result);
        })
        .catch((err) => {
          // An empty list with no explanation is worse than a visible
          // failure, so show the error rather than swallowing it.
          console.error("Failed to load deck:", err);
          setLoadError(err instanceof Error ? err.message : String(err));
        });
    } else {
      setTableData(EMPTY_REVIEW_STATE);
    }
  }, [deckName]);
  return (
    <div>
      {loadError !== null ? (
        <div>Could not load deck: {loadError}</div>
      ) : (
        <DeckTable reviewManifest={tableData} deckName={deckName} />
      )}
    </div>
  );
}
