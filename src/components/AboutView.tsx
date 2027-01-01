export default function About() {
  return (
    <div>
      <h2>About Hanja Graph</h2>
      <p>
        Hanja graph is a Korean flash card program and dictionary. You can use
        it to look up words, and to save and review flash cards using spaced
        repetition.
      </p>
      <p>
        It's designed to help you remember Korean vocabulary by leveraging Hanja
        as a mnemonic.
      </p>
      <p>
        See <a href="https://github.com/hanja-graph/hanja-graph">Github</a> for
        more information. This program is and always will be free.
      </p>
      <h3>Using offline</h3>
      <p>
        On iOS, if you add Hanja graph to your reading list, it will work
        offline. The site is designed in an offline-first manner, and does not
        connect to any backend services.
      </p>
      <h3>Saving data</h3>
      <p>
        After you review some cards, you will want to ensure that you don't lose
        these reviews.
      </p>
      <p>
        Your data is saved and persisted to your device. It will be retained as
        long as you don't clear your browsing data. You can export your data to
        a file using the "Sync" menu. This will give you the option of exporting
        the dump to your device or a cloud service such as Google Drive or
        iCloud. You should probably do this once every couple days.
      </p>
      <h3>Reporting errors</h3>
      <p>
        Data from Hanja Graph is taken from several online sources. These
        sources are available{" "}
        <a href="https://github.com/hanja-graph/hanja-graph/tree/master/src/assets/sources">
          here.
        </a>
      </p>
      <p>
        If you feel something needs to be added or corrected, open a pull
        request against one of these files.
      </p>
      <h3>Thanks</h3>
      <p>
        Thanks to the creators of the following algorithms, packages and data
        sources.
      </p>
      <ul>
        <li>
          <a href="https://github.com/dbravender/hanja-dictionary">
            Bravender Hanja Dictionary
          </a>
          (retrieved Jan 2, 2023)
        </li>
        <li>
          <a href="https://kaikki.org/dictionary/Korean/index.html">
            Korean machine-readable dictionary
          </a>
          (retrieved October 17, 2023), based on Wiktionary data.
        </li>
        <li>
          <a href="https://github.com/tatuylonen/wiktextract">Wiktextract</a>,
          used to produce the above dump.
        </li>
        <li>
          <a href="https://github.com/garfieldnate/kengdic">Kengdic</a>
          (retrieved October 17), a large crowdsourced Korean dictionary
          project. 2023.
        </li>
        <li>
          <a href="https://krdict.korean.go.kr">
            한국어기초사전 (Korean Basic Dictionary)
          </a>{" "}
          (retrieved December 19, 2026), from the National Institute of Korean
          Language; licensed under CC BY-SA 2.0 KR. The default word-list
          source, and the source of the example sentences (용례) shown on the
          word page.
        </li>
        <li>
          <a href="https://github.com/evanclan/OpenJLPT">OpenJLPT</a>{" "}
          (retrieved December 30, 2026), a JLPT N5–N1 vocabulary list licensed
          under CC BY-SA 4.0. The default Japanese word-list source.
        </li>
        <li>
          <a href="http://www.edrdg.org/jmdict/edict.html">JMdict/EDRDG</a>{" "}
          (retrieved December 30, 2026), a Japanese–English dictionary
          licensed under CC BY-SA 4.0, copyright James William BREEN &amp;
          EDRDG. An optional Japanese word-list source.
        </li>
        <li>
          <a href="https://www.mdbg.net/chinese/dictionary">CC-CEDICT</a>{" "}
          (retrieved December 31, 2026), a Chinese–English dictionary with
          pinyin readings, licensed under CC BY-SA 4.0. The source of the
          Chinese word list, of the English glosses on the Vietnamese word
          list, and of the traditional↔simplified character map.
        </li>
        <li>
          <a href="https://github.com/catusf/tudien">tudien</a> (retrieved
          January 2, 2027), the Trung-Việt β (small) Chinese–Vietnamese
          dictionary, dedicated to the public domain under CC0. The source of
          the Vietnamese word list.
        </li>
        <li>
          <a href="https://www.unicode.org/charts/unihan.html">Unihan</a>{" "}
          (retrieved December 13, 2026), per-character data from The Unicode
          Consortium — the Korean hangul, Japanese and Chinese Mandarin
          readings and the Vietnamese Hán-Việt readings shown on word pages —
          licensed under the{" "}
          <a href="https://www.unicode.org/license.txt">Unihan license</a>.
        </li>
        <li>
          <a href="https://react.dev/">ReactJS</a>, the ubiquitious front-end
          framework.
        </li>
        <li>
          <a href="https://www.sqlite.org/index.html">SQLite</a>, the blazing
          fast local database service that works in WASM.{" "}
        </li>
        <li>
          <a href="https://en.wikipedia.org/wiki/SuperMemo">SM-2</a>, the second
          version of the SuperMemo algorithm.{" "}
        </li>
        <li>
          <a href="https://github.com/open-spaced-repetition/fsrs4anki">
            FSRS
          </a>{" "}
          (Free Spaced Repetition Scheduler), by Jarrett Ye, the modern
          spaced-repetition algorithm Hanja graph schedules cards with,
          licensed under the MIT license. The scheduler is a port of the{" "}
          <a href="https://github.com/open-spaced-repetition/py-fsrs">
            py-fsrs
          </a>{" "}
          reference implementation.
        </li>
      </ul>
    </div>
  );
}
