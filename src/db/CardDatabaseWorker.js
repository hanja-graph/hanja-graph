/*
 * This worker supports DB operations through OPFS.
 *
 * Not all browsers support the OPFS standard as of December 2022,
 * but this functionality entered mainstream Chrome in
 * literally the last browser update I installed. So
 * it appears to be entering web standards and since this
 * is a free-time project, with one user, I'm not particularly
 * concerned about compatibility.
 *
 * Safari for MacOS has OPFS support but doesn't appear to support
 * workers inside of workers. So this wasn't working on that browser
 * as of the time of this writing, on my Mac, though I'm not on
 * Monterey.
 *
 * Alternative strategies should be implemented if this module fails to
 * initialize.
 *
 * This is an ES module worker (Vite: { type: "module" }) which imports
 * the official @sqlite.org/sqlite-wasm package instead of relying on a
 * globally-loaded sqlite3.js script. The wasm binary and the OPFS async
 * proxy are resolved by the bundler via static new URL() references
 * inside the package's bundler-friendly build.
 */

import { sqlite3InitModule } from "./sqlite3InitModule.js";

console.log("service worker loaded");
const DICTIONARY_DB_FILE_NAME = "card_db.sqlite";
let dictionaryDBSingleton = undefined;
let sqlite3Singleton = undefined;
let poolSingleton = undefined;
// Memoized initialization promises. Several requests may be in flight at
// once (e.g. the word page firing reading-info and sibling queries
// concurrently), so engine/DB setup is shared through these promises
// instead of being re-run (or raced) by each message.
let initPromise = undefined;
let dictionaryDBPromise = undefined;
// The most recent engine-initialization error, if any. Kept so the init
// message handler can distinguish a multi-tab OPFS lock contention from
// other failures without discarding the underlying error object.
let lastInitError = undefined;

// Firefox throws a NoModificationAllowedError DOMException when a second
// tab tries to acquire the exclusive SyncAccessHandle that another tab
// already holds for the OPFS database file. The sqlite-wasm OPFS SAH pool
// re-throws that raw DOMException, so detecting it by name (or message)
// lets callers surface a clear, actionable message instead of silently
// falling back to the much smaller KVVFS (localStorage) provider.
const isContentionError = (error) => {
  if (!error) return false;
  const name = error.name || "";
  const message = error.message ? String(error.message) : "";
  return (
    name === "NoModificationAllowedError" ||
    /no modification allowed/i.test(message)
  );
};

const initDBEngineOnce = async function () {
  console.log("Attempting initialization of sqlite3.");
  try {
    const newSqlite3Singleton = await sqlite3InitModule();
    const capi = newSqlite3Singleton.capi;
    sqlite3Singleton = newSqlite3Singleton;
    poolSingleton = await sqlite3Singleton.installOpfsSAHPoolVfs();
    // Some failure modes (e.g. failing to acquire sync access handles on
    // an OPFS file already held open by another tab) can surface here as a
    // resolved non-pool value instead of a rejection. Validate the pool
    // before proceeding so callers can fall back to another provider.
    if (typeof poolSingleton?.OpfsSAHPoolDb !== "function") {
      console.log("Error while loading OPFS pool implementation");
      console.log(poolSingleton);
      poolSingleton = undefined;
      return undefined;
    }
    console.log("Successfully initialized OPFS pool implementation");
    console.log(
      `sqlite3 version=${capi.sqlite3_libversion()}, sourceId=${capi.sqlite3_sourceid()}`
    );
    // Return the pool so the init handler treats a successful engine
    // initialization as success. Without this the function falls through
    // and resolves undefined, which the caller misreads as a failure and
    // silently falls back to the KVVFS (localStorage) provider — which
    // cannot hold the full dictionary DB and then fails with SQLITE_IOERR.
    return poolSingleton;
  } catch (error) {
    console.log("Error while loading OPFS");
    console.log(error);
    lastInitError = error;
    return undefined;
  }
};

const initDBEngine = async function () {
  if (!initPromise) {
    initPromise = initDBEngineOnce().then((result) => {
      if (!result) {
        // Initialization failed (e.g. OPFS lock contention). Clear the
        // memoized promise so a later request can retry, matching the
        // behavior before memoization was introduced.
        initPromise = undefined;
      }
      return result;
    });
  }
  return initPromise;
};

const mountDictionaryDatabaseOnce = async (poolUtil, dbPath) => {
  if (!dictionaryDBSingleton) {
    dictionaryDBSingleton = new poolUtil.OpfsSAHPoolDb(dbPath);
  }
  return dictionaryDBSingleton;
};

const mountDictionaryDatabase = async (poolUtil, dbPath) => {
  if (!dictionaryDBPromise) {
    dictionaryDBPromise = mountDictionaryDatabaseOnce(poolUtil, dbPath);
  }
  return dictionaryDBPromise;
};

onmessage = async function (e) {
  // Each message carries its own uuid, captured locally so concurrent
  // requests each respond to the caller that asked (a module-level
  // variable would be clobbered by the next message and responses would
  // be delivered to the wrong — or a never-resolved — caller).
  const requestUuid = e.data["uuid"];
  if (e.data["type"] !== undefined && e.data["type"] == "init") {
    // Always post a response for the "init" message, even when something
    // throws, so the main thread's initOPFSWorker() promise always
    // resolves (and can fall back to another query provider) instead of
    // hanging forever on an unhandled worker exception.
    try {
      const dbEngine = await initDBEngine();
      if (!dbEngine) {
        const contention = isContentionError(lastInitError);
        postMessage({
          initSucceeded: false,
          contention: contention,
          reason: contention
            ? "The OPFS database file is locked by another tab of this browser."
            : "Could not create DB engine.",
          uuid: requestUuid,
        });
        return;
      }
      const dictionaryDB = await mountDictionaryDatabase(
        dbEngine,
        DICTIONARY_DB_FILE_NAME
      );
      if (!dictionaryDB) {
        postMessage({
          initSucceeded: false,
          reason: "Could not create or access dictionary DB.",
          uuid: requestUuid,
        });
        return;
      }
      postMessage({
        initSucceeded: true,
        uuid: requestUuid,
      });
    } catch (error) {
      console.log("Error while initializing dictionary DB");
      console.log(error);
      const contention = isContentionError(error);
      postMessage({
        initSucceeded: false,
        contention: contention,
        reason: contention
          ? "The OPFS database file is locked by another tab of this browser."
          : "Could not create or access dictionary DB: " +
            (error && error.message ? error.message : String(error)),
        uuid: requestUuid,
      });
    }
    return;
  } else if (e.data["type"] !== undefined && e.data["type"] == "query") {
    if (!e.data["query"]) {
      throw new Error(
        "Invalid message; type was 'query' but no 'query' was specified."
      );
    }
    const dbEngine = await initDBEngine();
    if (!dbEngine) {
      // Engine initialization failed (e.g. OPFS lock contention or another
      // failure). Report it instead of dereferencing undefined below.
      postMessage({
        columns: [],
        values: [],
        error:
          lastInitError && lastInitError.message
            ? lastInitError.message
            : "Could not create DB engine.",
        uuid: requestUuid,
      });
      return;
    }
    const dictionaryDB = await mountDictionaryDatabase(
      dbEngine,
      DICTIONARY_DB_FILE_NAME
    );
    try {
      const resultRows = [];
      dictionaryDB.exec({
        sql: e.data["query"],
        rowMode: "object",
        resultRows: resultRows,
      });
      if (resultRows.length == 0) {
        postMessage({
          columns: [],
          values: [],
          error: e.message,
          uuid: requestUuid,
        });
        return;
      }
      const result = {
        columns: Object.getOwnPropertyNames(resultRows[0]),
        values: [],
        uuid: requestUuid,
      };
      for (let row of resultRows) {
        result.values.push(Object.values(row));
      }
      postMessage(result);
    } catch (error) {
      postMessage({
        columns: [],
        values: [],
        error: error.message,
        query:
          e.data !== undefined && e.data["query"] !== undefined
            ? e.data["query"]
            : undefined,
        uuid: requestUuid,
      });
    }
    return;
  } else if (e.data["type"] !== undefined && e.data["type"] == "export") {
    const dbEngine = await initDBEngine();
    const dictionaryDB = await mountDictionaryDatabase(
      dbEngine,
      DICTIONARY_DB_FILE_NAME
    );
    const dbArr = dbEngine.capi.sqlite3_js_db_export(dictionaryDB.pointer);
    postMessage({
      buffer: dbArr.buffer,
      uuid: requestUuid,
    });
  } else if (e.data["type"] !== undefined && e.data["type"] == "import") {
    const dbData = e.data["buffer"];
    if (!dbData) {
      postMessage({
        status: false,
        reason: "No buffer provided.",
        uuid: requestUuid,
      });
      return;
    }
    try {
      const dbEngine = await initDBEngine();
      let dictionaryDB = await mountDictionaryDatabase(
        dbEngine,
        DICTIONARY_DB_FILE_NAME
      );
      dictionaryDB.close();
      const root = await navigator.storage.getDirectory();
      const dbFileHandle = await root.getFileHandle(DICTIONARY_DB_FILE_NAME, {
        create: true,
      });
      const dbAccessHandle = await dbFileHandle.createSyncAccessHandle();
      const view = new DataView(dbData);
      const writtenSize = dbAccessHandle.write(view);
      await dbAccessHandle.flush();
      await dbAccessHandle.close();
      console.log(`Read ${writtenSize} bytes.`);
      dictionaryDB = await mountDictionaryDatabase(
        dbEngine,
        "/" + DICTIONARY_DB_FILE_NAME
      );
      postMessage({
        status: true,
        uuid: requestUuid,
      });
    } catch (error) {
      console.log(error);
      postMessage({
        status: false,
        reason: error && error.message ? error.message : String(error),
        uuid: requestUuid,
      });
    }
  }
};