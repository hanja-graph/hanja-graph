// Native iOS database provider. When the app runs inside the iOS WKWebView
// shell (see ios/), Swift exposes a "hanjaBridge" message handler that
// implements the same provider interface as the OPFS and KVVFS providers,
// backed by native SQLite. This module speaks the bridge protocol:
//
//   JS -> Swift, chunked postMessage (large payloads like seed scripts are
//   split so WebKit message bodies stay small):
//     {kind: "sql",         id, data}            x N, then {kind: "sql-end",         id}
//     {kind: "import",      id, data(base64)}    x N, then {kind: "import-end",      id}
//     {kind: "share",       id, name, data(b64)} x N, then {kind: "share-end",       id}
//     {kind: "cloud-write", id, fingerprint, data} x N, then {kind: "cloud-write-end", id}
//     {kind: "export",      id}                       (single message)
//     {kind: "share-db",    id}                       (single message)
//     {kind: "cloud-read",  id}                       (single message)
//
//   Swift -> JS, once per request id: window.__hanjaResolve(id, result)
//   where result is {columns, values} (query), {data} (export),
//   {ok, error?} (import/share/cloud-write) or
//   {ok, available, exists, data?, fingerprint?} (cloud-read). Providers
//   never throw: failures come back as {error} payloads, matching the
//   QueryResponse contract.

const BRIDGE_HANDLER_NAME = "hanjaBridge";

// Text chunks are measured in characters; binary chunks in bytes. 192KB is
// a multiple of 3 so each chunk base64-encodes independently.
const TEXT_CHUNK_CHARS = 256 * 1024;
const BINARY_CHUNK_BYTES = 192 * 1024;

export const isNativeBridgeAvailable = () => {
  return (
    typeof window !== "undefined" &&
    !!window.webkit &&
    !!window.webkit.messageHandlers &&
    !!window.webkit.messageHandlers[BRIDGE_HANDLER_NAME]
  );
};

// Same uuid scheme as OPFSQueryProvider: every request registers a resolver
// here, keyed by its id, and one persistent dispatcher resolves each response.
const pendingResolvers = new Map();

function uuidv4() {
  return "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) =>
    (
      c ^
      (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))
    ).toString(16)
  );
}

// Installs the dispatcher Swift calls back into. Installed lazily (not at
// module load) so the plain web build never gains a global.
let dispatcherInstalled = false;
const installDispatcher = () => {
  if (dispatcherInstalled || typeof window === "undefined") {
    return;
  }
  window.__hanjaResolve = (id, result) => {
    const resolve = pendingResolvers.get(id);
    if (resolve) {
      pendingResolvers.delete(id);
      resolve(result);
    }
  };
  dispatcherInstalled = true;
};

const postToBridge = (message) => {
  window.webkit.messageHandlers[BRIDGE_HANDLER_NAME].postMessage(message);
};

// Registers a resolver, then posts one or more chunks synchronously in
// order (WebKit delivers script messages in post order), and waits for the
// response carrying the same id.
const sendRequest = (id, chunks) => {
  installDispatcher();
  return new Promise((resolve) => {
    pendingResolvers.set(id, resolve);
    for (const chunk of chunks) {
      postToBridge(chunk);
    }
  });
};

// base64-encodes bytes in fixed-size chunks so each postMessage body stays
// small; String.fromCharCode is applied in sub-chunks to stay under the
// engine's argument-count limit.
const postBinaryRequest = (id, baseKind, endKind, bytes, extra) => {
  const chunks = [];
  const toBinaryString = (view) => {
    let binary = "";
    const SUB_CHUNK = 8192;
    for (let i = 0; i < view.length; i += SUB_CHUNK) {
      binary += String.fromCharCode.apply(null, view.subarray(i, i + SUB_CHUNK));
    }
    return binary;
  };
  const first = Object.assign({ kind: baseKind, id: id }, extra);
  for (let offset = 0; offset < bytes.length; offset += BINARY_CHUNK_BYTES) {
    const view = bytes.subarray(offset, offset + BINARY_CHUNK_BYTES);
    const chunk = Object.assign({}, first, { data: btoa(toBinaryString(view)) });
    // Only the first chunk may carry the extra fields (e.g. the share
    // file name), so later chunks strip them.
    if (offset > 0) {
      for (const key of Object.keys(extra || {})) {
        delete chunk[key];
      }
    }
    chunks.push(chunk);
  }
  chunks.push({ kind: endKind, id: id });
  return sendRequest(id, chunks);
};

const queryDB = async (query) => {
  const id = uuidv4();
  const chunks = [];
  for (let offset = 0; offset < query.length; offset += TEXT_CHUNK_CHARS) {
    chunks.push({
      kind: "sql",
      id: id,
      data: query.slice(offset, offset + TEXT_CHUNK_CHARS),
    });
  }
  chunks.push({ kind: "sql-end", id: id });
  return sendRequest(id, chunks);
};

const exportDB = async () => {
  const id = uuidv4();
  const data = await sendRequest(id, [{ kind: "export", id: id }]);
  const binary = atob(data.data || "");
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
};

const importDB = async (dbData) => {
  const id = uuidv4();
  const data = await postBinaryRequest(
    id,
    "import",
    "import-end",
    new Uint8Array(dbData)
  );
  if (data.ok) {
    return true;
  }
  console.log(`Native import failed: ${data.error}`);
  return false;
};

// Writes the given data to a file on the native side and presents the iOS
// share sheet (WKWebView cannot trigger programmatic anchor downloads).
export const shareDataAsFile = async (name, data) => {
  const bytes =
    typeof data === "string"
      ? new TextEncoder().encode(data)
      : new Uint8Array(data);
  const id = uuidv4();
  const result = await postBinaryRequest(id, "share", "share-end", bytes, {
    name: name,
  });
  return !!result.ok;
};

// Shares a copy of the card database itself (DbBrowser's Export button).
export const shareDatabaseFile = async () => {
  const id = uuidv4();
  const result = await sendRequest(id, [{ kind: "share-db", id: id }]);
  return !!result.ok;
};

// Reads the iCloud sync file (Documents/hanja-reviews.json in the ubiquity
// container). Returns {ok, available, exists, data?, fingerprint?}:
//   available: false  -> no ubiquity container (entitlement missing, iCloud
//                        unavailable): the sync engine treats this as a
//                        graceful no-op, not an error.
//   exists: false     -> container available but no cloud file yet.
//   data/fingerprint  -> file contents and its SHA-256 hex fingerprint,
//                        echoed back on cloud-write for the conditional
//                        replace.
export const cloudRead = async () => {
  const id = uuidv4();
  return sendRequest(id, [{ kind: "cloud-read", id: id }]);
};

// Conditionally replaces the iCloud sync file: the write only lands if the
// cloud copy still matches `fingerprint` (the SHA-256 hex of the version
// this device last read). Resolves with the full result object
// ({ok} or {ok: false, error}) so the sync engine can retry on "cloud
// changed" without re-reading the error shape.
export const cloudWrite = async (fingerprint, text) => {
  const id = uuidv4();
  return postBinaryRequest(
    id,
    "cloud-write",
    "cloud-write-end",
    new TextEncoder().encode(text),
    { fingerprint: fingerprint }
  );
};

export const getSwiftQueryFunctions = () => {
  return {
    queryDB: queryDB,
    exportDB: exportDB,
    importDB: importDB,
  };
};