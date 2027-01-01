import React from "react";
import { Link } from "react-router-dom";
import { Word } from "../data/CardDataProvider";

const hanjaChars = /[\u4E00-\u9FFF]/;

/**
 * The three display columns for a word, shared by the search results and
 * the deck browser:
 *
 * - 漢字: Japanese, Chinese and Vietnamese words always carry their
 *   headword in `hanja`; Korean words may not have one at all, in which
 *   case the hangul column's hanja characters (if any) stand in.
 * - 読: merges the former hangul and kana columns: Japanese words show
 *   their kana reading, Chinese words show their pinyin, Vietnamese words
 *   show their Hán-Việt reading, Korean words show their hangul (blank
 *   when it is really hanja, which the 漢字 column already displays).
 * - English: the gloss.
 */
function displayColumns(word: Word): Array<string | null> {
  const hasHanjaInHangul = hanjaChars.test(word.hangul);
  const displayHanja =
    word.isJapanese || word.isChinese || word.isVietnamese
      ? word.hanja
      : word.hanja ?? (hasHanjaInHangul ? word.hangul : null);
  const displayReading =
    word.isJapanese || word.isChinese || word.isVietnamese
      ? word.reading ?? ""
      : word.hanja
        ? word.hangul
        : hasHanjaInHangul
          ? ""
          : word.hangul;
  return [displayHanja, displayReading, word.english];
}

/**
 * Every data column links to the dictionary-style word page, which shows
 * everything the database knows about the word. The lookup key is the
 * word's hanjaHangul (hanja + reading, or the reading alone for
 * native-only words).
 */
function linkCell(word: Word, value: string | null) {
  return value ? (
    <Link to={`/word/${word.lang}/${word.hanjaHangul}`} className="word-link">
      {value}
    </Link>
  ) : (
    value ?? ""
  );
}

/**
 * The word table shared by the search results and the deck browser.
 *
 * `renderExtra`, when provided, adds a trailing column (the deck
 * browser's remove control); `emptyMessage` fills an empty result set
 * with a full-width row instead of leaving the body bare.
 */
export default function WordTable(props: {
  words: Array<Word>;
  emptyMessage?: string;
  extraHeader?: React.ReactNode;
  renderExtra?: (word: Word) => React.ReactNode;
}) {
  const columnCount = 3 + (props.renderExtra !== undefined ? 1 : 0);
  return (
    <table className="word-table">
      <thead>
        <tr>
          {["漢字", "読", "English"].map((columnName, i) => (
            <td key={i}>{columnName}</td>
          ))}
          {props.renderExtra !== undefined && (
            <td className="word-extra-cell">{props.extraHeader}</td>
          )}
        </tr>
      </thead>
      <tbody>
        {props.words.length === 0 && props.emptyMessage !== undefined && (
          <tr>
            <td colSpan={columnCount}>{props.emptyMessage}</td>
          </tr>
        )}
        {props.words.map((word, i) => (
          <tr key={i}>
            {displayColumns(word).map((value, j) => (
              <td key={j}>{linkCell(word, value)}</td>
            ))}
            {props.renderExtra !== undefined && (
              <td className="word-extra-cell">{props.renderExtra(word)}</td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}