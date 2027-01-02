// Type declarations for the native iOS bridge provider. The implementation
// is plain JS (like CardDatabase.js) and is only bundled by Vite; this file
// lets TSX consumers import the share helpers and pass typecheck.

interface SwiftQueryResponse {
  columns: Array<string>;
  values: Array<any>;
  error?: string | undefined;
}

interface SwiftQueryFunctions {
  queryDB(query: string): Promise<SwiftQueryResponse>;
  exportDB(): Promise<ArrayBuffer>;
  importDB(dbData: ArrayBuffer): Promise<boolean>;
}

/** True when running inside the iOS WKWebView shell with the hanjaBridge
 *  message handler installed. */
export function isNativeBridgeAvailable(): boolean;

/** Returns the provider function set matching the OPFS/KVVFS interface. */
export function getSwiftQueryFunctions(): SwiftQueryFunctions;

/** Writes data to a file on the native side and presents the iOS share
 *  sheet. Returns false if the native side reported a failure. */
export function shareDataAsFile(
  name: string,
  data: string | Uint8Array
): Promise<boolean>;

/** Shares a copy of the card database itself via the share sheet. */
export function shareDatabaseFile(): Promise<boolean>;

/** Result of a cloud-read bridge call. `available` is false when the
 *  ubiquity container is missing (no entitlement / iCloud off), in which
 *  case the sync engine treats the whole exchange as a no-op. */
export interface CloudReadResult {
  ok: boolean;
  available?: boolean;
  exists?: boolean;
  data?: string;
  fingerprint?: string;
  error?: string;
}

/** Result of a cloud-write bridge call. */
export interface CloudWriteResult {
  ok: boolean;
  error?: string;
}

/** Reads the iCloud sync file, returning its contents and SHA-256
 *  fingerprint (or the reason it is unavailable). */
export function cloudRead(): Promise<CloudReadResult>;

/** Conditionally replaces the iCloud sync file, but only if it still
 *  matches `fingerprint`. Returns the full result so callers can retry on
 *  a "cloud changed" conflict. */
export function cloudWrite(
  fingerprint: string,
  text: string
): Promise<CloudWriteResult>;