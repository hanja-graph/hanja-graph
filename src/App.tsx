import "./App.css";
import "./mobile.css";
import { useState, useEffect } from "react";
import DbBrowser from "./components/DbBrowser";
import CardView from "./components/CardView";
import WordView from "./components/WordView";
import StudyView from "./components/StudyView";
import DecksView from "./components/DecksView";
import SearchView from "./components/SearchView";
import DeckView from "./components/DeckView";
import SyncView from "./components/SyncView";
import About from "./components/AboutView";
import { initializeAndSeedDictionary } from "./data/CardDataProvider";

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

  useEffect(() => {
    if (!isInitialized && !isInitializing) {
      initializeAndSeedDictionary()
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
    return <div>{"Loading..."}</div>;
  } else {
    return (
      <div>
        <Routes>
          <Route path="/" element={<Layout />}>
            <Route path="search">
              <Route index element={<SearchView />} />
              <Route path=":searchQuery" element={<SearchView />} />
            </Route>
            <Route path="sync" element={<SyncView />} />
            <Route path="about" element={<About />} />
            <Route path="db" element={<DbBrowser />} />
            <Route path="card">
              <Route path="kr/:hanjaHangul" element={<CardWrapper lang="kr" />} />
              <Route path="jp/:hanjaHangul" element={<CardWrapper lang="jp" />} />
              <Route path="cn/:hanjaHangul" element={<CardWrapper lang="cn" />} />
              <Route path=":hanjaHangul" element={<LegacyCardRedirect />} />
            </Route>
            <Route path="word">
              <Route path="jp/:word" element={<WordWrapper lang="jp" />} />
              <Route path="kr/:word" element={<WordWrapper lang="kr" />} />
              <Route path="cn/:word" element={<WordWrapper lang="cn" />} />
            </Route>
            <Route path="decks" element={<DecksView />} />
            <Route path="study">
              <Route index element={<StudyWrapper />} />
              <Route path=":deckName" element={<StudyWrapper />} />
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
  return (
    <div>
      <header className="app-header">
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
          <Link to="/about" title="About">
            ℹ️<span className="app-nav-label"> About</span>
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

function CardWrapper(props: { lang: "jp" | "kr" | "cn" }) {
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

function WordWrapper(props: { lang: "jp" | "kr" | "cn" }) {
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
  let { deckName } = useParams();
  if (deckName == undefined) {
    return <div></div>;
  }
  return (
    <div>
      <StudyView deckName={deckName} />
    </div>
  );
}
