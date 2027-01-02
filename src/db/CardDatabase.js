import { initOPFSWorker, getOPFSQueryFunctions } from "./OPFSQueryProvider";
import {
  createOrGetDatabase,
  getKVVFSQueryFunctions,
} from "./KVVFSQueryProvider";
import {
  isNativeBridgeAvailable,
  getSwiftQueryFunctions,
} from "./SwiftQueryProvider";

let dbProviderSingleton = undefined;

const initializeQueryProvider = async () => {
  if (dbProviderSingleton) {
    return dbProviderSingleton;
  }
  // Inside the iOS app shell the native Swift provider is always available
  // and preferred: OPFS is disabled there and the bridge talks to native
  // SQLite directly.
  if (isNativeBridgeAvailable()) {
    dbProviderSingleton = getSwiftQueryFunctions();
    console.log("Initialized native Swift query provider.");
    return dbProviderSingleton;
  }
  const opfsInit = await initOPFSWorker();
  if (opfsInit.succeeded) {
    dbProviderSingleton = getOPFSQueryFunctions();
    console.log("Initialized OPFS query provider.");
    return dbProviderSingleton;
  }
  if (opfsInit.contention) {
    // The OPFS database file is held by an exclusive SyncAccessHandle in
    // another tab of this browser; a second tab can never open it. Falling
    // back to the KVVFS (localStorage) provider is pointless because it
    // cannot hold the full dictionary database, so surface a clear,
    // actionable error instead. dbProviderSingleton stays unset, so a
    // later call (e.g. after the user closes the other tab and retries)
    // will attempt OPFS again.
    throw new Error(
      "The card database is already open in another tab of this browser. " +
        "Please close the other tab, then reload this page."
    );
  }
  console.log("Failed to initialize OPFS query provider, trying KVVFS");
  const kvfsDatabase = await createOrGetDatabase();
  if (!kvfsDatabase) {
    throw new Error(
      "Could not initialize any query provider, so cannot provide access to a card database."
    );
  }
  dbProviderSingleton = getKVVFSQueryFunctions();
  console.log("Initialized LVVFS query provider.");
  return dbProviderSingleton;
};

export const queryDictionary = async (query) => {
  const dbProvider = await initializeQueryProvider();
  return await dbProvider.queryDB(query);
};

export const exportDatabase = async () => {
  const dbProvider = await initializeQueryProvider();
  return dbProvider.exportDB();
};

export const importDatabase = async (dbData) => {
  const dbProvider = await initializeQueryProvider();
  return dbProvider.importDB(dbData);
};
