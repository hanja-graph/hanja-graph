let dbWorkerSingleton = undefined;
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
  }
  return dbWorkerSingleton;
};

export const initOPFSWorker = async () => {
  const uuid = uuidv4();
  return new Promise((resolve) => {
    const dbWorker = createOrGetDbWorker();
    dbWorker.onmessage = function (e) {
      if (e.data["uuid"] === uuid) {
        // Resolve with structured info (not just a boolean) so the caller
        // can distinguish multi-tab OPFS lock contention — which must not
        // fall back to KVVFS — from other OPFS failures.
        resolve({
          succeeded:
            e.data.initSucceeded !== undefined ? e.data.initSucceeded : false,
          contention: !!e.data.contention,
          reason: e.data.reason,
        });
      }
    };
    dbWorker.postMessage({
      type: "init",
      uuid: uuid,
    });
  });
};

export const queryDB = async (query) => {
  return new Promise((resolve) => {
    const uuid = uuidv4();
    const dbWorker = createOrGetDbWorker();
    dbWorker.onmessage = function (e) {
      if (e.data["uuid"] === uuid) {
        resolve(e.data);
      }
    };
    dbWorker.postMessage({
      type: "query",
      query: query,
      uuid: uuid,
    });
  });
};

const exportDB = async () => {
  return new Promise((resolve) => {
    const dbWorker = createOrGetDbWorker();
    const uuid = uuidv4();
    dbWorker.onmessage = function (e) {
      if (e.data["uuid"] === uuid) {
        resolve(e.data.buffer);
      }
    };
    dbWorker.postMessage({
      type: "export",
      uuid: uuid,
    });
  });
};

const importDB = async (dbData) => {
  return new Promise((resolve) => {
    const uuid = uuidv4();
    const dbWorker = createOrGetDbWorker();
    dbWorker.onmessage = function (e) {
      if (e.data["uuid"] === uuid) {
        resolve(e.data.status);
      }
    };
    dbWorker.postMessage({
      type: "import",
      buffer: dbData,
      uuid: uuid,
    });
  });
};

export const getOPFSQueryFunctions = () => {
  return {
    queryDB: queryDB,
    exportDB: exportDB,
    importDB: importDB,
  };
};
