#if os(macOS)
import AppKit
#else
import UIKit
#endif
import os

private let log = Logger(subsystem: "com.weeklypapers.app", category: "Backup")

/// A copy of the app's own state kept in the user's folder (<folder>/.weeklypapers/backup.plist), so
/// a reinstall, a full uninstall or a new Mac can resume where the user left off: when they choose a
/// folder that holds a newer backup than this install has, the app offers to restore it.
///
/// Backed up: settings (allowlist below), Collections with labels and added dates, Come back later /
/// Dismissed, and My reading list. Not backed up: the folder bookmark (tied to this Mac), the Springer
/// key and school sign-in (they stay in the Keychain), and the issue cache (fetched again).
/// Papers/ (PDFs), Collections/ (label folders), Notes and Citations already live in the folder.
struct AppBackup {
    static let version = 1
    var savedAt: Date
    var defaults: [String: Any]
    var groupDefaults: [String: Any]
    var files: [String: Data]

    /// Settings copied into the backup. Window state, the folder bookmark, refresh times and the
    /// quick-start flag are left out on purpose.
    static let defaultsKeys = [
        "arxivEnabled", "biorxivEnabled", "citationFormat", "customPubmedJournals", "downloadLevel", "downloadNews", "medrxivEnabled",
        "downloadSelection", "emailBody", "emailSubject", "enabledJournals", "excludedFields", "filteredDisplay", "listTypes", "markColor",
        "notesLayout", "notesMode", "notesTheme", "pdfViewMode", "people", "peopleChosenJournalsOnly",
        "peopleOpenAlex", "peopleRange", "proxyPrefix", "pubmedEnabled", "pubmedJournalsOff",
        "readingListLabel", "showCommentsPane", "showPaperNotes", "summarySource", "titleFont", "topics", "typeOverrides", "updateSchedules",
        "widgetSelection",
    ]
    static let groupDefaultsKeys = [AppGroup.Key.rotationMinutes]

    /// The app's private state files, by the name used inside the backup.
    static var fileLocations: [String: URL] {
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!
        return [
            "collection.json": support.appendingPathComponent("collection.json"),
            "triage.json": support.appendingPathComponent("triage.json"),
            "reading-list.json": ReadingList.url,
            "labels.json": ReadingList.labelsURL,
        ]
    }

    static func folder(in root: URL) -> URL { root.appendingPathComponent(".weeklypapers", isDirectory: true) }
    static func file(in root: URL) -> URL { folder(in: root).appendingPathComponent("backup.plist") }

    /// When this install last wrote (or restored) a backup. Kept in a file, not UserDefaults, so writing
    /// it doesn't look like a settings change.
    static var markerURL: URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!
            .appendingPathComponent("backup-written")
    }
    static var localWrittenAt: Date? {
        (try? String(contentsOf: markerURL, encoding: .utf8)).flatMap { Double($0) }.map { Date(timeIntervalSince1970: $0) }
    }
    static func setLocalWrittenAt(_ date: Date) {
        try? String(date.timeIntervalSince1970).write(to: markerURL, atomically: true, encoding: .utf8)
    }

    // MARK: Capture and apply

    static func capture() -> AppBackup {
        let d = UserDefaults.standard, g = AppGroup.defaults
        var defs: [String: Any] = [:], group: [String: Any] = [:], files: [String: Data] = [:]
        for k in defaultsKeys { if let v = d.object(forKey: k) { defs[k] = v } }
        for k in groupDefaultsKeys { if let v = g.object(forKey: k) { group[k] = v } }
        for (name, url) in fileLocations { if let data = try? Data(contentsOf: url) { files[name] = data } }
        return AppBackup(savedAt: .now, defaults: defs, groupDefaults: group, files: files)
    }

    /// Everything but the date, to tell whether anything changed since the last write.
    var contentSignature: Data {
        let dict: [String: Any] = ["d": defaults, "g": groupDefaults, "f": files]
        return (try? PropertyListSerialization.data(fromPropertyList: dict, format: .binary, options: 0)) ?? Data()
    }

    func write(to root: URL) throws {
        let dict: [String: Any] = ["version": Self.version, "savedAt": savedAt, "defaults": defaults,
                                   "groupDefaults": groupDefaults, "files": files]
        let data = try PropertyListSerialization.data(fromPropertyList: dict, format: .binary, options: 0)
        try FileManager.default.createDirectory(at: Self.folder(in: root), withIntermediateDirectories: true)
        try data.write(to: Self.file(in: root), options: .atomic)
    }

    static func read(from root: URL) -> AppBackup? {
        guard let data = try? Data(contentsOf: file(in: root)),
              let dict = try? PropertyListSerialization.propertyList(from: data, format: nil) as? [String: Any],
              let savedAt = dict["savedAt"] as? Date,
              (dict["version"] as? Int ?? 0) <= version else { return nil }
        return AppBackup(savedAt: savedAt,
                         defaults: dict["defaults"] as? [String: Any] ?? [:],
                         groupDefaults: dict["groupDefaults"] as? [String: Any] ?? [:],
                         files: dict["files"] as? [String: Data] ?? [:])
    }

    /// Writes the backup's settings and files over this install's. Only allowlisted keys are touched.
    func apply() {
        let d = UserDefaults.standard, g = AppGroup.defaults
        for k in Self.defaultsKeys { d.set(defaults[k], forKey: k) }   // nil removes a key the backup didn't have
        for k in Self.groupDefaultsKeys { g.set(groupDefaults[k], forKey: k) }
        for (name, url) in Self.fileLocations {
            if let data = files[name] {
                try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
                try? data.write(to: url, options: .atomic)
            } else {
                try? FileManager.default.removeItem(at: url)
            }
        }
        d.set(true, forKey: "quickStartShown")
        d.synchronize(); g.synchronize()
    }

    /// A one-line summary for the restore prompt.
    var summary: String {
        var parts: [String] = []
        if let data = files["collection.json"],
           let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let papers = json["papers"] as? [Any] {
            parts.append("\(papers.count) papers in Collections")
        }
        if let data = files["reading-list.json"], let list = try? JSONSerialization.jsonObject(with: data) as? [Any], !list.isEmpty {
            parts.append("\(list.count) on your reading list")
        }
        if let data = defaults["topics"] as? Data, let list = try? JSONSerialization.jsonObject(with: data) as? [Any] {
            parts.append("\(list.count) topics")
        }
        if let data = defaults["people"] as? Data, let list = try? JSONSerialization.jsonObject(with: data) as? [Any], !list.isEmpty {
            parts.append("\(list.count) people")
        }
        return parts.joined(separator: ", ")
    }
}

extension Library {
    /// Starts keeping the backup up to date: after launch, on any settings change, and when the app
    /// comes to the front (the widget may have ticked reading-list items).
    func startBackups() {
        for name in [UserDefaults.didChangeNotification, Platform.didBecomeActive] {
            NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.scheduleBackup() }
            }
        }
        scheduleBackup()
    }

    /// Writes the backup a few seconds after the last change (nothing is written until a folder is chosen).
    func scheduleBackup() {
        scheduleSync()   // the same changes go to the other Macs
        guard hasFolder, !backupSuspended else { return }
        backupTask?.cancel()
        backupTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(3))
            guard let self, !Task.isCancelled, self.hasFolder, !self.backupSuspended else { return }
            self.writeBackupNow()
        }
    }

    func writeBackupNow() {
        let backup = AppBackup.capture()
        let signature = backup.contentSignature
        let target = AppBackup.file(in: downloadFolder)
        guard signature != lastBackupSignature || !FileManager.default.fileExists(atPath: target.path) else { return }
        do {
            try backup.write(to: downloadFolder)
            lastBackupSignature = signature
            AppBackup.setLocalWrittenAt(backup.savedAt)
        } catch {
            log.error("Backup failed: \(error.localizedDescription, privacy: .public)")
        }
    }

    /// The backup in a folder the user just picked, if it's newer than anything this install has written
    /// (so resuming from it makes sense). A folder other devices sync through is joined instead.
    func restorableBackup(in root: URL) -> AppBackup? {
        if !syncPeerNames(in: root).isEmpty { return nil }
        guard let backup = AppBackup.read(from: root) else { return nil }
        if let local = AppBackup.localWrittenAt, backup.savedAt <= local.addingTimeInterval(60) { return nil }
        return backup
    }

    static let restoreTitle = "Resume from this folder?"
    static func restoreMessage(_ backup: AppBackup) -> String {
        let when = backup.savedAt.formatted(date: .abbreviated, time: .shortened)
        let what = backup.summary.isEmpty ? "" : " (\(backup.summary))"
        return "This folder has Weekly Papers data saved on \(when)\(what).\n\nResume brings back your Collections, labels, reading list, Come back later / Dismissed and settings\(Platform.isMac ? ", then restarts the app" : ""). Your Springer key and library sign-in aren't in the backup; add them again if this is a new \(Platform.deviceKind).\n\nStart Fresh keeps this install as it is; the folder's backup is kept as previous-backup.plist."
    }

    /// "Start Fresh": keep the folder's old backup next to the one this install will write.
    func keepPreviousBackup(in root: URL) {
        let fm = FileManager.default, old = AppBackup.file(in: root)
        let previous = AppBackup.folder(in: root).appendingPathComponent("previous-backup.plist")
        try? fm.removeItem(at: previous)
        try? fm.moveItem(at: old, to: previous)
    }

    /// "Resume": use the folder and bring back its saved state.
    func restore(_ backup: AppBackup, from root: URL) {
        backupSuspended = true
        backupTask?.cancel()
        setDownloadFolder(root)
        backup.apply()
        AppBackup.setLocalWrittenAt(backup.savedAt)
        log.info("Restored backup from \(backup.savedAt, privacy: .public)")
    }

    #if os(macOS)
    /// Called with a folder the user just picked (before it's used). If it holds a backup newer than
    /// anything this install has written, asks whether to resume from it.
    /// Returns true when the app is restoring and about to restart (the caller should stop).
    func offerRestore(from root: URL) -> Bool {
        guard let backup = restorableBackup(in: root) else { return false }
        let alert = NSAlert()
        alert.messageText = Self.restoreTitle
        alert.informativeText = Self.restoreMessage(backup)
        alert.addButton(withTitle: "Resume")
        alert.addButton(withTitle: "Start Fresh")
        guard alert.runModal() == .alertFirstButtonReturn else {
            keepPreviousBackup(in: root)
            return false
        }
        restore(backup, from: root)
        relaunch()
        return true
    }

    /// Starts a fresh copy of the app and quits this one, so everything is read again from the restored state.
    private func relaunch() {
        let config = NSWorkspace.OpenConfiguration()
        config.createsNewApplicationInstance = true
        NSWorkspace.shared.openApplication(at: Bundle.main.bundleURL, configuration: config) { _, _ in
            DispatchQueue.main.async { NSApp.terminate(nil) }
        }
    }
    #endif
}
