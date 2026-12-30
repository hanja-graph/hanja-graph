import { useState, useEffect } from "react";
import {
  fuzzySearch,
  Word,
  addCardToDeck,
  addWord,
} from "../data/CardDataProvider";
import { Link, useNavigate, useParams } from "react-router-dom";

function SearchResults(props: { words: Array<Word>; searchQuery: string }) {
  const [deckName, setDeckName] = useState("default");
  const [newHanja, setNewHanja] = useState("");
  const [newHangul, setNewHangul] = useState("");
  const [newEnglish, setNewEnglish] = useState("");
  useEffect(() => {
    setNewHangul("");
    setNewHanja("");
    setNewEnglish("");
    const hanjaRe = /[\u4E00-\u9FFF]/u;
    const hangulRe = /[\u1100-\u11FF\u3130-\u318F\uAC00-\uD7A3]/gu;
    const alphaRe = /^[a-z0-9]+$/i;
    if (props.searchQuery.match(hanjaRe)) {
      setNewHanja(props.searchQuery);
    } else if (props.searchQuery.match(hangulRe)) {
      setNewHangul(props.searchQuery);
    } else if (props.searchQuery.match(alphaRe)) {
      setNewEnglish(props.searchQuery);
    }
  }, [props.searchQuery]);
  return (
    <div>
      <table className="search-table">
        <thead>
          <tr>
            {["漢字", "読", "english", "+"].map((columnName: any, i: any) => (
              <td key={i}>{columnName}</td>
            ))}
          </tr>
        </thead>

        <tbody>
          {props.words.map((word: Word, i: any) => (
            <tr key={i}>
              {(() => {
                const hanjaChars = /[\u4E00-\u9FFF]/;
                const hasHanjaInHangul = hanjaChars.test(word.hangul);
                const displayHanja = word.isJapanese
                  ? word.hanja
                  : word.hanja ?? (hasHanjaInHangul ? word.hangul : null);
                // The reading column merges the former hangul and kana columns:
                // Japanese words show their kana reading, Korean words show
                // their hangul (blank when it is really hanja, which the
                // 漢字 column already displays).
                const displayReading = word.isJapanese
                  ? word.reading ?? ""
                  : word.hanja
                    ? word.hangul
                    : hasHanjaInHangul
                      ? ""
                      : word.hangul;
                // Every data column links to the dictionary-style word page,
                // which shows everything the database knows about the word.
                // The lookup key is the word's hanjaHangul (hanja + reading,
                // or the reading alone for native-only words).
                const wordPath = `/word/${word.isJapanese ? "jp" : "kr"}/${word.hanjaHangul}`;
                const linkCell = (value: string | null) =>
                  value ? (
                    <Link to={wordPath} className="word-link">
                      {value}
                    </Link>
                  ) : (
                    value ?? ""
                  );
                return [
                  linkCell(displayHanja),
                  linkCell(displayReading),
                  linkCell(word.english),
                  word.isJapanese ? (
                    <span key="jp-plus">-</span>
                  ) : (
                    <button
                      key="plus"
                      onClick={() => {
                        addCardToDeck(deckName, word.hanja, word.hangul);
                      }}
                    >
                      +
                    </button>
                  ),
                ];
              })().map((col: any, i: any) => (
                <td key={i}>{col}</td>
              ))}
            </tr>
          ))}
          <tr>
            <td>
              <input
                size={3}
                type="text"
                value={newHanja}
                onChange={(e) => {
                  setNewHanja(e.target.value);
                }}
              />
            </td>
            <td>
              <input
                size={3}
                type="text"
                value={newHangul}
                onChange={(e) => {
                  setNewHangul(e.target.value);
                }}
              />
            </td>
            <td>
              <input
                size={3}
                type="text"
                value={newEnglish}
                onChange={(e) => {
                  setNewEnglish(e.target.value);
                }}
              />
            </td>
            <button
              disabled={
                !(newHanja.length === 0 || newHanja.length === newHangul.length)
              }
              onClick={() => {
                addWord(newHanja, newHangul, newEnglish).then(() => {
                  addCardToDeck(deckName, newHanja, newHangul);
                });
              }}
            >
              +
            </button>
            ,
          </tr>
        </tbody>
      </table>
      {"Add cards to: "}
      <input
        type="text"
        value={deckName}
        onChange={(e) => {
          setDeckName(e.target.value);
        }}
      />
    </div>
  );
}

export default function SearchView() {
  const [searchQueryInput, setSearchQueryInput] = useState("");
  const [tableData, setTableData] = useState<Array<Word>>([]);
  const { searchQuery } = useParams();
  const navigate = useNavigate();
  useEffect(() => {
    if (searchQuery !== undefined && searchQuery.length > 0) {
      setSearchQueryInput(searchQuery);
      fuzzySearch(searchQuery).then((result) => {
        console.log(result);
        setTableData(result);
      });
    } else {
      setTableData([]);
      setSearchQueryInput("");
    }
  }, [searchQuery]);
  return (
    <div>
      <form
        className="commentForm"
        onSubmit={(e) => {
          // Prevent the browser's native form submission. Without this,
          // clicking "Search" would also trigger a full page navigation,
          // which tears down the OPFS worker holding the database's
          // exclusive SyncAccessHandle and races the reloaded page's
          // attempt to re-acquire it (surfacing as a spurious
          // "database is already open in another tab" contention error).
          e.preventDefault();
          fuzzySearch(searchQueryInput).then((result) => {
            setTableData(result);
            navigate(`/search/${searchQueryInput}`);
          });
        }}
      >
        <input
          type="text"
          value={searchQueryInput}
          onChange={(e) => {
            setSearchQueryInput(e.target.value);
          }}
        />
        <button type="submit" disabled={searchQueryInput.length == 0}>
          Search
        </button>
      </form>
      <div>
        <SearchResults words={tableData} searchQuery={searchQueryInput} />
      </div>
    </div>
  );
}
