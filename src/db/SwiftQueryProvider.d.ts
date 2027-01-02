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