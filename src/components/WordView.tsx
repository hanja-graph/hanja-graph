import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  getWord,
  getJapaneseWord,
  getHanjaReadingInfo,
  HanjaReadingInfo,
  getSiblings,
  getJapaneseSiblings,
  Word,
} from "../data/CardDataProvider";

/**
 * Dictionary-style page for a single word. Unlike the card view (a study
 * aid that hides information behind interactions), this view shows
 * everything the database knows about the word: the word itself, its
 * reading, its english gloss, a per-character breakdown from
 * `hanja_readings` (Korean hangul, Japanese on/kun readings, Chinese
 * Mandarin, English definition), and sibling words sharing a character.
 *
 * `lang` selects the dictionary: "kr" looks the word up in `word_list`
 * (Korean), "jp" in `japanese_word_list` (Japanese). `word` is the word's
 * `hanjaHangul` key (hanja + reading, or the reading alone for native-only
 * words).
 */

interface CharacterDetail {
  readonly character: string;
  readonly info: HanjaReadingInfo | undefined;
  readonly siblings: Array<Word>;
}

interface WordViewProps {
  readonly lang: "jp" | "kr";
  readonly word: string;
}

export default function WordView(props: WordViewProps) {
  const [word, setWord] = useState<Word | undefined>(undefined);
  const [characters, setCharacters] = useState<Array<CharacterDetail>>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setWord(undefined);
    setCharacters([]);
    const load = async () => {
      try {
        const found =
          props.lang === "jp"
            ? await getJapaneseWord(props.word)
            : await getWord(props.word);
        if (cancelled) {
          return;
        }
        setWord(found);
        if (found && found.hanja !== null) {
          const details: Array<CharacterDetail> = [];
          for (const character of Array.from(found.hanja)) {
            const [info, siblings] = await Promise.all([
              getHanjaReadingInfo(character),
              props.lang === "jp"
                ? getJapaneseSiblings(character, found.reading ?? found.hangul)
                : getSiblings(character, found.hangul),
            ]);
            if (cancelled) {
              return;
            }
            details.push({ character: character, info: info, siblings: siblings });
          }
          setCharacters(details);
        }
      } catch (err) {
        console.error("WordView: failed to load word", err);
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [props.lang, props.word]);

  if (loading) {
    return <div>{"Loading..."}</div>;
  }
  if (!word) {
    return (
      <div>
        <p>
          No {props.lang === "jp" ? "Japanese" : "Korean"} word found for
          {" "}
          {props.word}.
        </p>
        <Link to="/search">Back to search</Link>
      </div>
    );
  }

  const reading = word.isJapanese ? word.reading : word.hangul;
  const script = word.isJapanese ? "jp" : "kr";

  return (
    <div>
      <h2>
        {word.hanja ?? ""}
        {word.hanja !== null && reading ? " " : ""}
        {reading ?? ""}
      </h2>
      <table>
        <tbody>
          <tr>
            <td>language</td>
            <td>{props.lang === "jp" ? "Japanese" : "Korean"}</td>
          </tr>
          {word.hanja !== null && (
            <tr>
              <td>hanja</td>
              <td>{word.hanja}</td>
            </tr>
          )}
          <tr>
            <td>{word.isJapanese ? "reading (kana)" : "hangul"}</td>
            <td>{reading}</td>
          </tr>
          {word.glosses !== undefined && word.glosses.length > 0 ? (
            word.glosses.map((gloss, i) => (
              <tr key={i}>
                <td>english ({gloss.source})</td>
                <td>{gloss.english}</td>
              </tr>
            ))
          ) : (
            <tr>
              <td>english</td>
              <td>{word.english}</td>
            </tr>
          )}
          {word.priority !== undefined && (
            <tr>
              <td>priority</td>
              <td>{word.priority}</td>
            </tr>
          )}
        </tbody>
      </table>

      {characters.length > 0 && (
        <div>
          <h3>Characters</h3>
          {characters.map((detail) => (
            <div key={detail.character}>
              <h4>
                {detail.character}
                {detail.info?.koreanHangul
                  ? ` (${detail.info.koreanHangul})`
                  : ""}
              </h4>
              <table>
                <tbody>
                  {detail.info?.japaneseOn && (
                    <tr>
                      <td>japanese on-yomi</td>
                      <td>{detail.info.japaneseOn}</td>
                    </tr>
                  )}
                  {detail.info?.japaneseKun && (
                    <tr>
                      <td>japanese kun-yomi</td>
                      <td>{detail.info.japaneseKun}</td>
                    </tr>
                  )}
                  {detail.info?.chineseMandarin && (
                    <tr>
                      <td>chinese (mandarin)</td>
                      <td>{detail.info.chineseMandarin}</td>
                    </tr>
                  )}
                  {detail.info?.definition && (
                    <tr>
                      <td>definition</td>
                      <td>{detail.info.definition}</td>
                    </tr>
                  )}
                </tbody>
              </table>
              {detail.siblings.length > 0 && (
                <div>
                  <p>Words sharing {detail.character}:</p>
                  <ul>
                    {detail.siblings.map((sibling, i) => (
                      <li key={i}>
                        <Link to={`/word/${script}/${sibling.hanjaHangul}`}>
                          {sibling.hanja ?? ""} {sibling.hangul}
                        </Link>
                        {" — "}
                        {sibling.english}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}