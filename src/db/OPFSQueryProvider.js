let dbWorkerSingleton = undefined;

// Every request registers a resolver here, keyed by its uuid, and one
// persistent message listener dispatches each response to the matching
// resolver. Previously each call overwrote dbWorker.onmessage, so a
// second concurrent request clobbered the in-flight handler and the
// first request's promise never resolved (e.g. the word page firing
// reading-info and sibling queries concurrently hung on "Loading...").
const pendingResolvers = new Map();

function uuidv4() {
  return "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) =>
    (
      c ^
      (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))
    ).toString(16)
  );
}

const createOrGetDbWorker = () => {
  if (!dbWorkerSingleton) {
    // ES module worker; Vite resolves the static import of
    // @sqlite.org/sqlite-wasm (and its wasm/proxy assets) at build time.
    dbWorkerSingleton = new Worker(
      new URL("./CardDatabaseWorker.js", import.meta.url),
      {
        type: "module",
      }
    );
    // One persistent listener for every response, so concurrent requests
    // never clobber each other's handler. Messages without a known uuid
    // (or arriving after their resolver already ran) are ignored.
    dbWorkerSingleton.addEventListener("message", function (e) {
      const responseUuid = e.data ? e.data["uuid"] : undefined;
      const resolve = pendingResolvers.get(responseUuid);
      if (resolve) {
        pendingResolvers.delete(responseUuid);
        resolve(e.data);
      }
    });
  }
  return dbWorkerSingleton;
};

// Post a message and wait for the response carrying the same uuid.
// Returns the raw response data; callers interpret it per message type.
const sendRequest = (message) => {
  const uuid = uuidv4();
  const dbWorker = createOrGetDbWorker();
  return new Promise((resolve) => {
    pendingResolvers.set(uuid, resolve);
    dbWorker.postMessage(Object.assign({}, message, { uuid: uuid }));
  });
};

export const initOPFSWorker = async () => {
  const data = await sendRequest({ type: "init" });
  // Resolve with structured info (not just a boolean) so the caller
  // can distinguish multi-tab OPFS lock contention — which must not
  // fall back to KVVFS — from other OPFS failures.
  return {
    succeeded: data.initSucceeded !== undefined ? data.initSucceeded : false,
    contention: !!data.contention,
    reason: data.reason,
  };
};

export const queryDB = async (query) => {
  return sendRequest({ type: "query", query: query });
};

const exportDB = async () => {
  const data = await sendRequest({ type: "export" });
  return data.buffer;
};

const importDB = async (dbData) => {
  const data = await sendRequest({ type: "import", buffer: dbData });
  return data.status;
};

export const getOPFSQueryFunctions = () => {
  return {
    queryDB: queryDB,
    exportDB: exportDB,
    importDB: importDB,
  };
};