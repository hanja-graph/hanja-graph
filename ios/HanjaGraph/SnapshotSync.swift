import Foundation
import SQLite3

// iCloud snapshot sync for the card database.
//
// The working database always lives in Application Support, so SQLite never
// touches a synced folder. The ubiquity container (when iCloud is available)
// holds a single consistent *snapshot* produced with `VACUUM INTO`:
//
//   - push (app backgrounding): VACUUM INTO a consistent copy of the working
//     database, then atomically move it into place as the snapshot.
//   - pull (launch, before the web view loads): if the snapshot exists and is
//     newer than the working database — or the working database is missing —
//     verify it with PRAGMA integrity_check and replace the working database.
//
// Concurrent use across devices is last-writer-wins (the newer snapshot wins
// whole); this design deliberately trades that for never handing iCloud a
// half-written database file.
enum SnapshotSync {
    static let snapshotFileName = "card-db-snapshot.sqlite"

    // MARK: - Paths

    /// The working database: always local, never in a synced folder.
    static func databaseURL(fileManager: FileManager = .default) -> URL? {
        guard let applicationSupportURL = fileManager.urls(
            for: .applicationSupportDirectory, in: .userDomainMask
        ).first else { return nil }
        try? fileManager.createDirectory(
            at: applicationSupportURL, withIntermediateDirectories: true)
        return applicationSupportURL.appendingPathComponent("card-db.sqlite")
    }

    /// The snapshot inside the iCloud ubiquity container, or nil when the
    /// container is unavailable (no iCloud, signed out, or no entitlement).
    /// Recomputed on every call so a mid-session availability change is not
    /// missed.
    static func snapshotURL(fileManager: FileManager = .default) -> URL? {
        // Test hook: the "SnapshotDirectoryOverride" UserDefaults key (set on
        // the simulator via `xcrun simctl spawn <UDID> defaults write
        // com.stalbaum.hanjagraph ...`) redirects the snapshot to a local
        // directory, so push/pull can be exercised without iCloud
        // entitlements. Cannot be set on a real device.
        if let override = UserDefaults.standard.string(forKey: "SnapshotDirectoryOverride"),
            !override.isEmpty {
            let directory = URL(fileURLWithPath: override, isDirectory: true)
            try? fileManager.createDirectory(
                at: directory, withIntermediateDirectories: true)
            return directory.appendingPathComponent(snapshotFileName)
        }
        guard let containerURL = fileManager.url(forUbiquityContainerIdentifier: nil) else {
            return nil
        }
        let documentsURL = containerURL.appendingPathComponent("Documents", isDirectory: true)
        try? fileManager.createDirectory(
            at: documentsURL, withIntermediateDirectories: true)
        return documentsURL.appendingPathComponent(snapshotFileName)
    }

    // MARK: - Push (backgrounding)

    /// Writes a consistent snapshot of `databaseURL` into the ubiquity
    /// container. Best-effort: any failure is logged and ignored; the next
    /// backgrounding tries again.
    static func pushSnapshot(
        databaseURL: URL, completion: @escaping (Bool) -> Void
    ) {
        DispatchQueue.global(qos: .userInitiated).async {
            let success = pushSnapshotSync(databaseURL: databaseURL)
            DispatchQueue.main.async { completion(success) }
        }
    }

    private static func pushSnapshotSync(databaseURL: URL) -> Bool {
        guard FileManager.default.fileExists(atPath: databaseURL.path) else {
            // Nothing seeded yet; nothing to sync.
            return true
        }
        guard let snapshotURL = snapshotURL() else {
            // iCloud unavailable; the local database is all there is.
            return true
        }

        // VACUUM INTO refuses to overwrite, so build the snapshot under a
        // temporary name first, then move it into place. A rename within the
        // container is atomic, so iCloud only ever sees a complete file.
        let tempURL = snapshotURL.deletingLastPathComponent()
            .appendingPathComponent(".\(snapshotFileName).tmp")
        try? FileManager.default.removeItem(at: tempURL)

        let quotedTemp = tempURL.path.replacingOccurrences(of: "'", with: "''")
        var db: OpaquePointer?
        guard sqlite3_open_v2(
            databaseURL.path, &db, SQLITE_OPEN_READONLY, nil
        ) == SQLITE_OK, let db else {
            if let db { sqlite3_close(db) }
            NSLog("SnapshotSync: could not open working database for VACUUM INTO")
            return false
        }
        var errorMessage: UnsafeMutablePointer<CChar>?
        var vacuumResult: Int32 = SQLITE_OK
        // The bridge may still be executing a query at the moment we
        // background, in which case the VACUUM sees a write lock; retry
        // briefly before giving up (the next backgrounding will try again).
        for _ in 0..<3 {
            vacuumResult = sqlite3_exec(
                db, "VACUUM INTO '\(quotedTemp)'", nil, nil, &errorMessage)
            if vacuumResult != SQLITE_BUSY { break }
            if let errorMessage { sqlite3_free(errorMessage) }
            errorMessage = nil
            usleep(500_000)  // 0.5 s
        }
        if vacuumResult != SQLITE_OK {
            let message = errorMessage.map { String(cString: $0) } ?? "unknown error"
            sqlite3_free(errorMessage)
            sqlite3_close(db)
            try? FileManager.default.removeItem(at: tempURL)
            NSLog("SnapshotSync: VACUUM INTO failed: \(message)")
            return false
        }
        sqlite3_close(db)

        do {
            // replaceItemAt requires the destination to exist; on the first
            // push there is nothing to replace, so move directly.
            if FileManager.default.fileExists(atPath: snapshotURL.path) {
                _ = try FileManager.default.replaceItemAt(
                    snapshotURL, withItemAt: tempURL)
            } else {
                try FileManager.default.moveItem(at: tempURL, to: snapshotURL)
            }
            return true
        } catch {
            NSLog("SnapshotSync: could not place snapshot: \(error)")
            try? FileManager.default.removeItem(at: tempURL)
            return false
        }
    }

    // MARK: - Pull (launch)

    /// Replaces the working database with the iCloud snapshot when the
    /// snapshot is newer (or the working database is missing). Called before
    /// the web view loads, so the app never seeds over a newer snapshot.
    static func pullSnapshot(
        databaseURL: URL, completion: @escaping (Bool) -> Void
    ) {
        DispatchQueue.global(qos: .userInitiated).async {
            let success = pullSnapshotSync(databaseURL: databaseURL)
            DispatchQueue.main.async { completion(success) }
        }
    }

    private static func pullSnapshotSync(databaseURL: URL) -> Bool {
        guard let snapshotURL = snapshotURL() else {
            // iCloud unavailable; keep whatever is local.
            return true
        }
        guard FileManager.default.fileExists(atPath: snapshotURL.path) else {
            // First run on this device (or never pushed yet).
            return true
        }

        // Last-writer-wins: pull only when the snapshot is newer than the
        // working copy (or the working copy is missing entirely).
        if FileManager.default.fileExists(atPath: databaseURL.path),
            let snapshotDate = modificationDate(of: snapshotURL),
            let localDate = modificationDate(of: databaseURL),
            snapshotDate <= localDate {
            return true
        }

        // Never adopt a file we cannot prove is consistent.
        guard isConsistentSQLite(at: snapshotURL) else {
            NSLog("SnapshotSync: snapshot failed integrity_check; keeping local database")
            return false
        }

        do {
            // Copy into Application Support under a temporary name, then swap
            // atomically. Stale -wal/-journal sidecars from the old database
            // must not survive the swap.
            let tempURL = databaseURL.deletingLastPathComponent()
                .appendingPathComponent(".\(databaseURL.lastPathComponent).tmp")
            try? FileManager.default.removeItem(at: tempURL)
            try FileManager.default.copyItem(at: snapshotURL, to: tempURL)
            try? FileManager.default.removeItem(at: databaseURL)
            try? FileManager.default.removeItem(
                at: URL(fileURLWithPath: databaseURL.path + "-wal"))
            try? FileManager.default.removeItem(
                at: URL(fileURLWithPath: databaseURL.path + "-journal"))
            try FileManager.default.moveItem(at: tempURL, to: databaseURL)
            return true
        } catch {
            NSLog("SnapshotSync: could not adopt snapshot: \(error)")
            return false
        }
    }

    // MARK: - Helpers

    private static func modificationDate(of url: URL) -> Date? {
        (try? url.resourceValues(forKeys: [.contentModificationDateKey]))?
            .contentModificationDate
    }

    private static func isConsistentSQLite(at url: URL) -> Bool {
        var db: OpaquePointer?
        guard sqlite3_open_v2(
            url.path, &db, SQLITE_OPEN_READONLY, nil
        ) == SQLITE_OK, let db else {
            if let db { sqlite3_close(db) }
            return false
        }
        defer { sqlite3_close(db) }
        var statement: OpaquePointer?
        guard sqlite3_prepare_v2(
            db, "PRAGMA integrity_check", -1, &statement, nil
        ) == SQLITE_OK, let statement else {
            return false
        }
        defer { sqlite3_finalize(statement) }
        let result = sqlite3_step(statement)
        guard result == SQLITE_ROW else { return false }
        guard let text = sqlite3_column_text(statement, 0) else { return false }
        return String(cString: text) == "ok"
    }
}