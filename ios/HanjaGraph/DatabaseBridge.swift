import Foundation
import SQLite3
import UIKit
import WebKit

// Native SQLite provider for the web app, reached over the "hanjaBridge"
// message handler.
//
// Wire protocol (all messages are JSON-serializable dictionaries):
//
//   JS -> Swift, chunked (large payloads, e.g. multi-megabyte seed scripts,
//   are split because WebKit message bodies should stay small):
//     {kind: "sql",    id, data}            x N, then {kind: "sql-end",    id}
//     {kind: "import", id, data(base64)}    x N, then {kind: "import-end", id}
//     {kind: "share",  id, name, data(b64)} x N, then {kind: "share-end",  id}
//     {kind: "export", id}                       (single message)
//     {kind: "share-db", id}                     (single message)
//
//   Chunks of one request are posted synchronously in order, and WebKit
//   delivers script messages in post order, so no sequence numbers are
//   needed.
//
//   Swift -> JS, once per request id, via evaluateJavaScript:
//     window.__hanjaResolve(id, result)
//   where result is one of:
//     {columns: [...], values: [[...]]}                  query succeeded
//     {columns: [], values: [], error: "..."}             query failed
//     {data: "<base64>"}                                  database export
//     {ok: true} / {ok: false, error: "..."}              import / share
//
// Providers never throw: failures come back as {error} payloads, matching
// the JS-side QueryResponse contract.
final class DatabaseBridge: NSObject, WKScriptMessageHandler {
    weak var webView: WKWebView?
    weak var presentingViewController: UIViewController?

    // Chunk buffers for in-flight uploads; message handlers are all invoked
    // on the main thread, so no locking is needed.
    private var sqlChunks: [String] = []
    private var importChunks: [Data] = []
    private var shareChunks: [Data] = []
    private var shareName = "export.bin"

    private let databaseURL: URL

    override init() {
        // Prefer the iCloud ubiquity container when it is available, so the
        // database follows the user's iCloud account; otherwise keep it in
        // Application Support for the app's installed lifetime.
        if let containerURL = FileManager.default.url(forUbiquityContainerIdentifier: nil) {
            let documentsURL =
                containerURL.appendingPathComponent("Documents", isDirectory: true)
            try? FileManager.default.createDirectory(
                at: documentsURL, withIntermediateDirectories: true)
            databaseURL = documentsURL.appendingPathComponent("card-db.sqlite")
        } else {
            let applicationSupportURL = FileManager.default.urls(
                for: .applicationSupportDirectory, in: .userDomainMask
            ).first!
            try? FileManager.default.createDirectory(
                at: applicationSupportURL, withIntermediateDirectories: true)
            databaseURL = applicationSupportURL.appendingPathComponent("card-db.sqlite")
        }
        super.init()
    }

    // MARK: - Message handling

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage
    ) {
        guard let body = message.body as? [String: Any],
            let kind = body["kind"] as? String,
            let id = body["id"] as? String
        else {
            NSLog("DatabaseBridge: ignoring malformed message: \(message.body)")
            return
        }
        switch kind {
        case "sql":
            sqlChunks.append(body["data"] as? String ?? "")
        case "sql-end":
            runSQLScript(id: id)
        case "export":
            exportDatabase(id: id)
        case "import":
            appendBase64Chunk(body["data"] as? String, to: &importChunks)
        case "import-end":
            importDatabase(id: id)
        case "share":
            // Only the first chunk carries the name; later chunks must not
            // reset it to the default.
            if let name = body["name"] as? String {
                shareName = (name as NSString).lastPathComponent
            }
            appendBase64Chunk(body["data"] as? String, to: &shareChunks)
        case "share-end":
            shareBlob(id: id)
        case "share-db":
            shareDatabase(id: id)
        default:
            resolve(id, object: ["ok": false, "error": "Unknown message kind '\(kind)'"])
        }
    }

    private func appendBase64Chunk(_ base64: String?, to buffer: inout [Data]) {
        guard let base64, !base64.isEmpty, let decoded = Data(base64Encoded: base64) else {
            return
        }
        buffer.append(decoded)
    }

    // MARK: - SQL execution

    private func runSQLScript(id: String) {
        let script = sqlChunks.joined()
        sqlChunks = []
        DispatchQueue.global(qos: .userInitiated).async {
            let result = self.executeScript(script)
            DispatchQueue.main.async {
                self.resolve(id, object: result)
            }
        }
    }

    // Runs a full SQL script (one or many statements) and collects rows from
    // every statement that returns any. Seed scripts produce no rows, so they
    // resolve to {columns: [], values: []}.
    private func executeScript(_ script: String) -> [String: Any] {
        if script.isEmpty {
            return ["columns": [], "values": []]
        }
        var db: OpaquePointer?
        guard sqlite3_open_v2(
            databaseURL.path, &db,
            SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE, nil
        ) == SQLITE_OK, let db else {
            let message = db.map { String(cString: sqlite3_errmsg($0)) } ?? "unknown error"
            if let db { sqlite3_close(db) }
            return errorResult("Could not open the card database: \(message)")
        }
        defer { sqlite3_close(db) }

        var columns: [String] = []
        var values: [[Any]] = []
        var failure: String?

        // withCString gives a NUL-terminated UTF-8 copy of the script, which
        // is exactly what sqlite3_prepare_v2 expects (nByte = -1).
        script.withCString { cString in
            var pending: UnsafePointer<CChar> = cString
            while true {
                var statement: OpaquePointer?
                var tail: UnsafePointer<CChar>?
                guard sqlite3_prepare_v2(db, pending, -1, &statement, &tail) == SQLITE_OK
                else {
                    failure = String(cString: sqlite3_errmsg(db))
                    return
                }
                guard let statement else {
                    // Only whitespace (or nothing) remains in the script.
                    return
                }
                self.step(statement, db: db, columns: &columns, values: &values, failure: &failure)
                sqlite3_finalize(statement)
                if failure != nil { return }
                guard let tail else { return }
                pending = tail
            }
        }

        if let failure {
            return errorResult(failure)
        }
        return ["columns": columns, "values": values]
    }

    private func step(
        _ statement: OpaquePointer,
        db: OpaquePointer,
        columns: inout [String],
        values: inout [[Any]],
        failure: inout String?
    ) {
        let columnCount = sqlite3_column_count(statement)
        while true {
            switch sqlite3_step(statement) {
            case SQLITE_ROW:
                if columns.isEmpty && columnCount > 0 {
                    columns = (0..<columnCount).compactMap { index in
                        guard let name = sqlite3_column_name(statement, index) else { return nil }
                        return String(cString: name)
                    }
                }
                var row: [Any] = []
                row.reserveCapacity(Int(columnCount))
                for index in 0..<columnCount {
                    row.append(columnValue(statement, index) ?? NSNull())
                }
                values.append(row)
            case SQLITE_DONE:
                return
            default:
                failure = String(cString: sqlite3_errmsg(db))
                return
            }
        }
    }

    private func columnValue(_ statement: OpaquePointer, _ index: Int32) -> Any? {
        switch sqlite3_column_type(statement, index) {
        case SQLITE_INTEGER:
            return Int(sqlite3_column_int64(statement, index))
        case SQLITE_FLOAT:
            return sqlite3_column_double(statement, index)
        case SQLITE_TEXT:
            guard let text = sqlite3_column_text(statement, index) else { return nil }
            return String(cString: text)
        case SQLITE_BLOB:
            let byteCount = Int(sqlite3_column_bytes(statement, index))
            guard let bytes = sqlite3_column_blob(statement, index), byteCount > 0 else {
                return Data()
            }
            return Data(bytes: bytes, count: byteCount).base64EncodedString()
        default:
            return nil  // SQL NULL
        }
    }

    private func errorResult(_ message: String) -> [String: Any] {
        ["columns": [], "values": [], "error": message]
    }

    // MARK: - Export / import

    private func exportDatabase(id: String) {
        DispatchQueue.global(qos: .userInitiated).async {
            // A missing file (fresh install, nothing seeded yet) exports as
            // empty rather than failing.
            let data = (try? Data(contentsOf: self.databaseURL)) ?? Data()
            DispatchQueue.main.async {
                self.resolve(id, object: ["data": data.base64EncodedString()])
            }
        }
    }

    private func importDatabase(id: String) {
        var combined = Data()
        for chunk in importChunks {
            combined.append(chunk)
        }
        importChunks = []
        DispatchQueue.global(qos: .userInitiated).async {
            do {
                try FileManager.default.createDirectory(
                    at: self.databaseURL.deletingLastPathComponent(),
                    withIntermediateDirectories: true
                )
                try combined.write(to: self.databaseURL, options: .atomic)
                DispatchQueue.main.async {
                    self.resolve(id, object: ["ok": true])
                }
            } catch {
                let message = error.localizedDescription
                DispatchQueue.main.async {
                    self.resolve(id, object: ["ok": false, "error": message])
                }
            }
        }
    }

    // MARK: - Share sheet exports

    // Writes an uploaded blob (e.g. the user-data JSON dump) to a temporary
    // file and presents the system share sheet, since WKWebView cannot
    // trigger programmatic anchor downloads.
    private func shareBlob(id: String) {
        var combined = Data()
        for chunk in shareChunks {
            combined.append(chunk)
        }
        shareChunks = []
        let name = shareName
        shareName = "export.bin"
        DispatchQueue.global(qos: .userInitiated).async {
            let tempURL = FileManager.default.temporaryDirectory.appendingPathComponent(name)
            do {
                try combined.write(to: tempURL, options: .atomic)
                DispatchQueue.main.async {
                    self.presentShareSheet(items: [tempURL])
                    self.resolve(id, object: ["ok": true])
                }
            } catch {
                let message = error.localizedDescription
                DispatchQueue.main.async {
                    self.resolve(id, object: ["ok": false, "error": message])
                }
            }
        }
    }

    // Shares a copy of the card database itself (DbBrowser's Export button).
    private func shareDatabase(id: String) {
        DispatchQueue.global(qos: .userInitiated).async {
            let tempURL = FileManager.default.temporaryDirectory
                .appendingPathComponent("card-db.sqlite")
            do {
                let data = try Data(contentsOf: self.databaseURL)
                try data.write(to: tempURL, options: .atomic)
                DispatchQueue.main.async {
                    self.presentShareSheet(items: [tempURL])
                    self.resolve(id, object: ["ok": true])
                }
            } catch {
                let message = error.localizedDescription
                DispatchQueue.main.async {
                    self.resolve(id, object: ["ok": false, "error": message])
                }
            }
        }
    }

    private func presentShareSheet(items: [URL]) {
        guard let viewController = presentingViewController else { return }
        let activityViewController = UIActivityViewController(
            activityItems: items, applicationActivities: nil)
        // iPad requires a popover anchor for the share sheet.
        if let popover = activityViewController.popoverPresentationController {
            popover.sourceView = viewController.view
            popover.sourceRect = CGRect(
                x: viewController.view.bounds.midX,
                y: viewController.view.bounds.midY,
                width: 0,
                height: 0
            )
            popover.permittedArrowDirections = []
        }
        viewController.present(activityViewController, animated: true)
    }

    // MARK: - Resolving pending JS requests

    private func resolve(_ id: String, object: [String: Any]) {
        guard let webView else { return }
        do {
            let resultData = try JSONSerialization.data(withJSONObject: object)
            guard let resultJSON = String(data: resultData, encoding: .utf8) else {
                NSLog("DatabaseBridge: could not serialize response for \(id)")
                return
            }
            // NSJSONSerialization refuses bare strings at the top level, so
            // quote the request id by hand (ids are uuids, but escape fully).
            webView.evaluateJavaScript(
                "window.__hanjaResolve(\(Self.jsString(id)), \(resultJSON))",
                completionHandler: nil
            )
        } catch {
            NSLog("DatabaseBridge: failed to serialize response for \(id): \(error)")
        }
    }

    private static func jsString(_ value: String) -> String {
        var escaped = ""
        escaped.reserveCapacity(value.count + 2)
        escaped.append("\"")
        for scalar in value.unicodeScalars {
            switch scalar {
            case "\\": escaped.append("\\\\")
            case "\"": escaped.append("\\\"")
            case "\n": escaped.append("\\n")
            case "\r": escaped.append("\\r")
            case "\t": escaped.append("\\t")
            default:
                if scalar.value < 0x20 {
                    escaped.append(String(format: "\\u%04X", scalar.value))
                } else {
                    escaped.append(Character(scalar))
                }
            }
        }
        escaped.append("\"")
        return escaped
    }
}