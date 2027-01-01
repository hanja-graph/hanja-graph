import { useState, useEffect, useRef } from "react";
import { fuzzySearch, Word } from "../data/CardDataProvider";
import { Link, useNavigate, useParams } from "react-router-dom";

function SearchResults(props: { words: Array<Word>; hasSearched: boolean }) {
  // Before any search has run there is nothing to head, so the table (and
  // its 漢字/読/English headers) stays hidden entirely. Once a search has
  // run, the headers always show — even for an empty result set, which
  // gets a "No results found." row below them.
  if (props.words.length === 0 && !props.hasSearched) {
    return null;
  }
  return (
    <div>
      <table className="search-table">
        <thead>
          <tr>
            {["漢字", "読", "English"].map((columnName: any, i: any) => (
              <td key={i}>{columnName}</td>
            ))}
          </tr>
        </thead>

        <tbody>
          {props.words.length === 0 && (
            <tr>
              <td colSpan={3}>No results found.</td>
            </tr>
          )}
          {props.words.map((word: Word, i: any) => (
            <tr key={i}>
              {(() => {
                const hanjaChars = /[\u4E00-\u9FFF]/;
                const hasHanjaInHangul = hanjaChars.test(word.hangul);
                // Japanese and Chinese words always carry their headword
                // in `hanja`; Korean words may not have one at all.
                const displayHanja =
                  word.isJapanese || word.isChinese
                    ? word.hanja
                    : word.hanja ?? (hasHanjaInHangul ? word.hangul : null);
                // The reading column merges the former hangul and kana columns:
                // Japanese words show their kana reading, Chinese words show
                // their pinyin, Korean words show their hangul (blank when it
                // is really hanja, which the 漢字 column already displays).
                const displayReading =
                  word.isJapanese || word.isChinese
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
                const wordPath = `/word/${word.lang}/${word.hanjaHangul}`;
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
                ];
              })().map((col: any, i: any) => (
                <td key={i}>{col}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function SearchView() {
  const [searchQueryInput, setSearchQueryInput] = useState("");
  const [tableData, setTableData] = useState<Array<Word>>([]);
  // True once a search has run (with or without results). Distinguishes
  // "no search yet" (hide the table) from "search came back empty" (show
  // the headers plus a no-results message).
  const [hasSearched, setHasSearched] = useState(false);
  const { searchQuery } = useParams();
  const navigate = useNavigate();
  const searchInputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // Focus the search box whenever no search is active, so the user can
    // start typing right away instead of having to tap/click first. When a
    // search IS active we deliberately leave the box unfocused: the results
    // are what the user wants to look at, and on mobile an auto-focused
    // input pops the keyboard and blocks scrolling. If the box still holds
    // focus from just before the search (e.g. the user submitted a query),
    // release it so the keyboard closes; tapping the box re-focuses it
    // explicitly whenever the user wants to refine the search.
    if (searchQuery === undefined || searchQuery.length === 0) {
      searchInputRef.current?.focus();
    } else if (document.activeElement === searchInputRef.current) {
      searchInputRef.current?.blur();
    }
  }, [searchQuery]);
  useEffect(() => {
    if (searchQuery !== undefined && searchQuery.length > 0) {
      setSearchQueryInput(searchQuery);
      fuzzySearch(searchQuery).then((result) => {
        console.log(result);
        setTableData(result);
        setHasSearched(true);
      });
    } else {
      setTableData([]);
      setHasSearched(false);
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
            setHasSearched(true);
            navigate(`/search/${searchQueryInput}`);
          });
        }}
      >
        <input
          ref={searchInputRef}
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
        <SearchResults words={tableData} hasSearched={hasSearched} />
      </div>
    </div>
  );
}
