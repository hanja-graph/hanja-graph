import "./App.css";
import "./mobile.css";
import { useState, useEffect, useRef } from "react";
import DbBrowser from "./components/DbBrowser";
import CardView from "./components/CardView";
import WordView from "./components/WordView";
import StudyView from "./components/StudyView";
import DecksView from "./components/DecksView";
import SearchView from "./components/SearchView";
import DeckView from "./components/DeckView";
import SyncView from "./components/SyncView";
import About from "./components/AboutView";
import SettingsView from "./components/SettingsView";
import {
  DEFAULT_STUDY_MODE,
  initializeAndSeedDictionary,
  SeedProgress,
  STUDY_MODES,
  StudyMode,
} from "./data/CardDataProvider";
import { runUserDataSync } from "./data/UserDataSync";

import {
  Routes,
  Route,
  Outlet,
  Link,
  useParams,
  Navigate,
} from "react-router-dom";
const debug = false;

export default function App() {
  const [isInitialized, setIsInitialized] = useState(false);
  const [isInitializing, setIsInitializing] = useState(false);
  const [initError, setInitError] = useState<string | undefined>(undefined);
  const [seedProgress, setSeedProgress] = useState<SeedProgress | undefined>(
    undefined
  );
  // Fast initialization should not flash a loading indicator: only show
  // one if initialization is still running after a short delay.
  const [showLoading, setShowLoading] = useState(false);
  // Once any step has reported actual seeding, the whole run counts as a
  // seeding run, so the seeding message stays for the remaining steps.
  const seedingStarted = useRef(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setShowLoading(true), 400);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!isInitialized && !isInitializing) {
      initializeAndSeedDictionary((progress) => {
        if (progress.seeding) {
          seedingStarted.current = true;
        }
        setSeedProgress(progress);
      })
        .then(() => {
          setIsInitialized(true);
        })
        .catch((error) => {
          // Surface the failure (e.g. the database being locked by another
          // tab) instead of leaving the user on "Loading..." forever.
          console.error("Database initialization failed:", error);
          setInitError(
            error && error.message ? error.message : String(error)
          );
        });
    }
    setIsInitializing(true);
  });

  // Once the database is ready, install the native background-sync trigger
  // and kick off one sync pass (a no-op outside the iOS app or when sync
  // is disabled).
  useEffect(() => {
    if (!isInitialized) {
      return;
    }
    window.__hanjaTriggerSync = () => {
      void runUserDataSync();
    };
    void runUserDataSync();
  }, [isInitialized]);
  if (!isInitialized) {
    if (initError) {
      return (
        <div>
          <p>The card database could not be initialized:</p>
          <p>{initError}</p>
          <button onClick={() => window.location.reload()}>Reload</button>
        </div>
      );
    }
    if (!showLoading) {
      // Initialization finished (or is about to finish) before the delay
      // elapsed; render nothing rather than flashing an indicator.
      return null;
    }
    // Once a step has reported actual seeding, the whole run is a
    // one-time seeding, so the seeding message stays for the rest.
    const seeding = seedingStarted.current;
    return (
      <div className="app-loading">
        <div className="app-loading-spinner" aria-hidden="true" />
        {seeding ? (
          <>
            <p>
              Seeding database, this could take a few seconds. This will
              only happen once.
            </p>
            {seedProgress !== undefined && (
              <>
                <div
                  className="app-loading-bar"
                  role="progressbar"
                  aria-valuenow={seedProgress.step}
                  aria-valuemin={0}
                  aria-valuemax={seedProgress.total}
                >
                  <div
                    className="app-loading-bar-fill"
                    style={{
                      width: `${
                        (seedProgress.step / seedProgress.total) * 100
                      }%`,
                    }}
                  />
                </div>
                <p className="app-loading-step">
                  {seedProgress.label} ({seedProgress.step} of{" "}
                  {seedProgress.total})
                </p>
              </>
            )}
          </>
        ) : (
          <p>Opening the card database…</p>
        )}
      </div>
    );
  } else {
    return (
      <div>
        <Routes>
          <Route path="/" element={<Layout />}>
            {/* The bare root has no content of its own: land on the search
                page so a fresh load (or a bookmarked "/" URL) shows a
                usable screen instead of an empty body. */}
            <Route index element={<Navigate to="/search" replace />} />
            <Route path="search">
              <Route index element={<SearchView />} />
              <Route path=":searchQuery" element={<SearchView />} />
            </Route>
            <Route path="sync" element={<SyncView />} />
            <Route path="settings" element={<SettingsView />} />
            <Route path="about" element={<About />} />
            <Route path="db" element={<DbBrowser />} />
            <Route path="card">
              <Route path="kr/:hanjaHangul" element={<CardWrapper lang="kr" />} />
              <Route path="jp/:hanjaHangul" element={<CardWrapper lang="jp" />} />
              <Route path="cn/:hanjaHangul" element={<CardWrapper lang="cn" />} />
              <Route path="vn/:hanjaHangul" element={<CardWrapper lang="vn" />} />
              <Route path=":hanjaHangul" element={<LegacyCardRedirect />} />
            </Route>
            <Route path="word">
              <Route path="jp/:word" element={<WordWrapper lang="jp" />} />
              <Route path="kr/:word" element={<WordWrapper lang="kr" />} />
              <Route path="cn/:word" element={<WordWrapper lang="cn" />} />
              <Route path="vn/:word" element={<WordWrapper lang="vn" />} />
            </Route>
            <Route path="decks" element={<DecksView />} />
            <Route path="study">
              <Route index element={<StudyWrapper />} />
              <Route path=":deckName" element={<StudyWrapper />} />
              <Route path=":deckName/:mode" element={<StudyWrapper />} />
            </Route>
            <Route path="editDeck">
              <Route index element={<DeckView />} />
              <Route path=":deckName" element={<DeckView />} />
            </Route>
            <Route path="*" element={<Navigate to={"/search"} />} />
          </Route>
        </Routes>
      </div>
    );
  }
}

function Layout() {
  const headerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const header = headerRef.current;
    if (!header) {
      return;
    }
    // Publish the header's height as a CSS variable so fixed surfaces
    // (the study page) can position themselves just below it. The header
    // wraps on narrow screens, so its height is observed rather than
    // assumed.
    const publish = () => {
      document.documentElement.style.setProperty(
        "--app-header-height",
        `${header.getBoundingClientRect().height}px`
      );
    };
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(header);
    return () => observer.disconnect();
  }, []);

  return (
    <div>
      <header className="app-header" ref={headerRef}>
        <Link to="/search" className="app-title">
          漢字地図
        </Link>
        <nav className="app-nav">
          <Link to="/search" title="Search">
            🔍<span className="app-nav-label"> Search</span>
          </Link>
          <Link to="/decks" title="Decks">
            📚<span className="app-nav-label"> Decks</span>
          </Link>
          <Link to="/sync" title="Sync">
            🔄<span className="app-nav-label"> Sync</span>
          </Link>
          <Link to="/settings" title="Settings">
            ⚙️<span className="app-nav-label"> Settings</span>
          </Link>
          {debug && (
            <Link to="/db" title="Database">
              🗄<span className="app-nav-label"> Database</span>
            </Link>
          )}
        </nav>
      </header>
      <div>
        <Outlet />
      </div>
    </div>
  );
}

function CardWrapper(props: { lang: "jp" | "kr" | "cn" | "vn" }) {
  const { hanjaHangul } = useParams();
  if (hanjaHangul == undefined) {
    return (
      <div>
        Did not get a card.
        <li>
          <Link to="/">Home</Link>
        </li>
      </div>
    );
  }
  return (
    <div>
      <CardView hanjaHangul={hanjaHangul} />
    </div>
  );
}

/**
 * Redirects the old `/card/:hanjaHangul` path to its new home under the
 * Korean dictionary, `/card/kr/:hanjaHangul`. Kept so existing bookmarks and
 * links keep working after the card routes were reorganised by language.
 */
function LegacyCardRedirect() {
  const { hanjaHangul } = useParams();
  if (hanjaHangul == undefined) {
    return <Navigate to={"/card/kr"} replace />;
  }
  return <Navigate to={`/card/kr/${hanjaHangul}`} replace />;
}

function WordWrapper(props: { lang: "jp" | "kr" | "cn" | "vn" }) {
  const { word } = useParams();
  if (word == undefined) {
    return (
      <div>
        Did not get a word.
        <li>
          <Link to="/">Home</Link>
        </li>
      </div>
    );
  }
  return (
    <div>
      <WordView lang={props.lang} word={word} />
    </div>
  );
}

function StudyWrapper() {
  let { deckName, mode } = useParams();
  if (deckName == undefined) {
    return <div></div>;
  }
  // A missing or unknown mode falls back to the original study mode.
  const studyMode: StudyMode =
    mode != undefined && (STUDY_MODES as readonly string[]).includes(mode)
      ? (mode as StudyMode)
      : DEFAULT_STUDY_MODE;
  return (
    <div>
      <StudyView deckName={deckName} mode={studyMode} />
    </div>
  );
}
