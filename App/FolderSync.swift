#if os(macOS)
import AppKit
#else
import UIKit
#endif
import Foundation
import os

private let syncLog = Logger(subsystem: "com.weeklypapers.app", category: "Sync")

/// Syncing Macs through the user's folder. The folder lives in iCloud Drive, Dropbox, Google Drive,
/// Syncthing or similar; that service moves the files. PDFs (with their highlights), notes,
/// citations, supplementary files and label folders are already files in the folder. The rest
/// (Collections, labels, reading list, Come back later / Dismissed and settings) is kept in
/// <folder>/.weeklypapers/sync/: one file per Mac, written only by that Mac (SyncMerge.swift).
///
/// Per Mac, never synced: the on/off switch itself, the folder bookmark, the Springer key and school
/// sign-in (Keychain), the issue cache, last-read pages and window positions. tmp/ moves into the
/// app's own caches while syncing is on, so downloads for reading don't travel between Macs.
struct SyncPeer: Identifiable, Equatable {
    let id: String
    let name: String
    let updated: Date
}

extension Library {
    static let syncFolderName = "sync"
    static let syncPollInterval: Duration = .seconds(15)

    // MARK: Per-Mac identity

    static var syncDeviceID: String {
        let d = UserDefaults.standard
        if let id = d.string(forKey: "syncDeviceID") { return id }
        let id = UUID().uuidString
        d.set(id, forKey: "syncDeviceID")
        return id
    }

    static var syncDeviceName: String { Platform.deviceName }

    func syncFolder(in root: URL) -> URL {
        AppBackup.folder(in: root).appendingPathComponent(Self.syncFolderName, isDirectory: true)
    }

    private var ownSyncFile: URL {
        syncFolder(in: downloadFolder).appendingPathComponent("\(Self.syncDeviceID).json")
    }

    /// Where tmp/ goes while syncing: the app's own caches (local to this Mac).
    static let localTmpFolder = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first!
        .appendingPathComponent("tmp", isDirectory: true)

    // MARK: Which cloud service holds the folder

    /// "iCloud Drive", "Dropbox"… when the folder is inside one, nil when it doesn't look synced.
    var folderSyncService: String? {
        let path = downloadFolder.resolvingSymlinksInPath().path
        if path.contains("/Library/Mobile Documents/") { return "iCloud Drive" }
        if (try? downloadFolder.resourceValues(forKeys: [.isUbiquitousItemKey]).isUbiquitousItem) == true { return "iCloud Drive" }
        if let r = path.range(of: "/Library/CloudStorage/") {
            let provider = path[r.upperBound...].prefix { $0 != "/" }
            let name = provider.split(separator: "-").first.map(String.init) ?? String(provider)
            switch name.lowercased() {
            case "googledrive": return "Google Drive"
            case "onedrive": return "OneDrive"
            default: return name
            }
        }
        if path.lowercased().contains("/dropbox/") { return "Dropbox" }
        if path.lowercased().contains("/sync/") || path.lowercased().contains("syncthing") { return "a sync folder" }
        return nil
    }

    // MARK: Turning it on and off

    func setSyncEnabled(_ on: Bool) {
        guard on != syncEnabled else { return }
        let oldTmp = tmpFolder
        syncEnabled = on
        UserDefaults.standard.set(on, forKey: "syncEnabled")
        moveTmpContents(from: oldTmp, to: tmpFolder)
        refreshFullIssueIndex()
        if on {
            startSync()
        } else {
            syncPollTask?.cancel(); syncPollTask = nil
            syncDebounce?.cancel(); syncDebounce = nil
            syncPeers = []
            syncProblem = nil
        }
    }

    private func moveTmpContents(from old: URL, to new: URL) {
        let fm = FileManager.default
        guard old.standardizedFileURL != new.standardizedFileURL, fm.fileExists(atPath: old.path) else { return }
        try? fm.createDirectory(at: new, withIntermediateDirectories: true)
        for item in (try? fm.contentsOfDirectory(at: old, includingPropertiesForKeys: nil)) ?? [] {
            let target = new.appendingPathComponent(item.lastPathComponent)
            if !fm.fileExists(atPath: target.path) { try? fm.moveItem(at: item, to: target) }
        }
        if ((try? fm.contentsOfDirectory(atPath: old.path)) ?? []).allSatisfy({ $0.hasPrefix(".") }) {
            try? fm.removeItem(at: old)
        }
    }

    /// At launch (when on) and when switched on: sync now, then look for the other Macs' changes
    /// every 15 seconds.
    func startSync() {
        guard syncEnabled else { return }
        syncPollTask?.cancel()
        syncPollTask = Task { [weak self] in
            self?.syncNow()
            while !Task.isCancelled {
                try? await Task.sleep(for: Self.syncPollInterval)
                guard let self, !Task.isCancelled, self.syncEnabled else { return }
                if self.peerFilesChanged() { self.syncNow() }
            }
        }
    }

    /// Something changed here: sync a few seconds after the last change.
    func scheduleSync() {
        guard syncEnabled, hasFolder else { return }
        syncDebounce?.cancel()
        syncDebounce = Task { [weak self] in
            try? await Task.sleep(for: .seconds(3))
            guard let self, !Task.isCancelled else { return }
            self.syncNow()
        }
    }

    // MARK: The sync

    /// Records this Mac's changes, takes in the other Macs' changes, applies what's newer, and
    /// writes this Mac's file.
    func syncNow() {
        guard syncEnabled, hasFolder else { return }
        let folderPath = downloadFolder.standardizedFileURL.path
        var ledger = loadSyncLedger()
        let firstTime = ledger.folder != folderPath
        if firstTime { ledger = SyncLedger(folder: folderPath) }

        let peers = readPeerFiles()
        // Values from before syncing started lose to values another Mac already shares (they get
        // time -1); the first Mac's get 0. Real changes get the clock time.
        let time = firstTime ? (peers.isEmpty ? 0 : -1) : Date().timeIntervalSince1970
        var changedHere = SyncMerge.stamp(syncSnapshot(), into: &ledger.entries, time: time, device: Self.syncDeviceID)
        if changedHere { ledger.updated = max(ledger.updated, Date().timeIntervalSince1970) }

        let merged = SyncMerge.merge(ledger.entries, with: peers.map(\.entries))
        let incoming = SyncMerge.valueChanges(from: ledger.entries, to: merged)
        ledger.entries = merged
        if !incoming.isEmpty {
            applySync(merged, changed: incoming)
            // Take the app's own spelling of the values just applied (same meaning, maybe different
            // text), so they don't look like new local changes next time.
            let after = syncSnapshot()
            for k in incoming {
                if let v = after[k], let e = ledger.entries[k], let ev = e.v, v != ev, SyncMerge.same(v, ev) {
                    ledger.entries[k]?.v = v
                }
            }
            syncLog.info("Took \(incoming.count, privacy: .public) changes from other Macs")
            changedHere = true
        }

        saveSyncLedger(ledger)
        if changedHere || firstTime || !FileManager.default.fileExists(atPath: ownSyncFile.path) {
            writeOwnSyncFile(ledger)
        }
        syncPeers = peers.map { SyncPeer(id: $0.device, name: $0.name, updated: Date(timeIntervalSince1970: $0.updated)) }
            .sorted { $0.updated > $1.updated }
        lastSyncAt = .now
    }

    // MARK: This Mac's state as keys

    /// Everything that syncs, flattened: "c|id" collected paper (+ date added), "x|id" ✕'d in
    /// Collections, "l|label", "m|label|id" label membership, "tl|id" Come back later, "td|id"
    /// Dismissed, "tr|id" brought back, "r|id" reading list (+ position), "s|key" a setting.
    func syncSnapshot() -> [String: String] {
        let enc = JSONEncoder()
        enc.outputFormatting = [.sortedKeys]
        func json<T: Encodable>(_ x: T) -> String? { (try? enc.encode(x)).flatMap { String(data: $0, encoding: .utf8) } }
        var out: [String: String] = [:]
        for (id, p) in collected { out["c|" + id] = json(CollectedRecord(paper: p, added: collectionAdded[id])) }
        for (id, date) in collectionRemovals { out["x|" + id] = String(date.timeIntervalSinceReferenceDate) }
        for l in labels { out["l|" + l] = "1" }
        for (l, ids) in labelMembers { for id in ids { out["m|" + l + "|" + id] = "1" } }
        for (id, p) in laterPapers { out["tl|" + id] = json(p) }
        for id in dismissedIDs { out["td|" + id] = "1" }
        for id in restoredIDs { out["tr|" + id] = "1" }
        for (i, item) in readingList.enumerated() {
            var item = item
            item.labels = nil   // derived from Collections
            out["r|" + item.id] = json(ReadingRecord(item: item, pos: i))
        }
        for k in Self.syncedSettingKeys { if let v = Self.settingValue(k) { out["s|" + k] = v } }
        return out
    }

    private struct CollectedRecord: Codable { var paper: Paper; var added: Date? }
    private struct ReadingRecord: Codable { var item: ReadingItem; var pos: Int }

    /// Rebuilds the synced state from the merged table and saves it like any local change.
    private func applySync(_ table: [String: SyncEntry], changed: Set<String>) {
        let dec = JSONDecoder()
        var newCollected: [String: Paper] = [:], added: [String: Date] = [:], removals: [String: Date] = [:]
        var newLabels: [String] = [], members: [String: Set<String>] = [:]
        var later: [String: Paper] = [:], dismissed = Set<String>(), restored = Set<String>()
        var reading: [(Int, ReadingItem)] = []
        for (k, e) in table {
            guard let v = e.v, let bar = k.firstIndex(of: "|") else { continue }
            let kind = k[..<bar], rest = String(k[k.index(after: bar)...])
            switch kind {
            case "c":
                if let r = try? dec.decode(CollectedRecord.self, from: Data(v.utf8)) {
                    newCollected[rest] = r.paper
                    if let a = r.added { added[rest] = a }
                }
            case "x": if let t = Double(v) { removals[rest] = Date(timeIntervalSinceReferenceDate: t) }
            case "l": newLabels.append(rest)
            case "m":
                if let last = rest.lastIndex(of: "|") {
                    members[String(rest[..<last]), default: []].insert(String(rest[rest.index(after: last)...]))
                }
            case "tl": if let p = try? dec.decode(Paper.self, from: Data(v.utf8)) { later[rest] = p }
            case "td": dismissed.insert(rest)
            case "tr": restored.insert(rest)
            case "r": if let r = try? dec.decode(ReadingRecord.self, from: Data(v.utf8)) { reading.append((r.pos, r.item)) }
            default: break
            }
        }
        let kinds = Set(changed.compactMap { $0.split(separator: "|", maxSplits: 1).first.map(String.init) })

        if !kinds.isDisjoint(with: ["c", "x", "l", "m"]) {
            if newCollected != collected { collected = newCollected }
            collectionAdded = added
            collectionRemovals = removals
            labels = Self.sortedLabels(newLabels)
            labelMembers = members
            storeCollection()
            refreshLabels()
        }
        if !kinds.isDisjoint(with: ["tl", "td", "tr"]) {
            laterPapers = later
            dismissedIDs = dismissed
            restoredIDs = restored
            storeTriage()
        }
        if kinds.contains("r") {
            let items = reading.sorted { $0.0 != $1.0 ? $0.0 < $1.0 : $0.1.id < $1.1.id }.map(\.1)
            readingList = items
            storeReadingList()
        }
        if kinds.contains("s") {
            for k in changed where k.hasPrefix("s|") {
                Self.setSettingValue(String(k.dropFirst(2)), table[k]?.v)
            }
            settings.reloadSyncedValues()
            startAutoDownloads()
        }
        publishWidget()
    }

    // MARK: Settings

    /// The settings that follow you between Macs: the same list the folder backup keeps.
    static var syncedSettingKeys: [String] { AppBackup.defaultsKeys }

    /// A setting as text: "j:" JSON, "s:" text, "b:" true/false, "n:" number.
    static func settingValue(_ key: String) -> String? {
        guard let o = UserDefaults.standard.object(forKey: key) else { return nil }
        if let data = o as? Data { return String(data: data, encoding: .utf8).map { "j:" + $0 } }
        if let s = o as? String { return "s:" + s }
        if let n = o as? NSNumber {
            if CFGetTypeID(n) == CFBooleanGetTypeID() { return "b:" + (n.boolValue ? "true" : "false") }
            return "n:" + n.stringValue
        }
        return nil
    }

    static func setSettingValue(_ key: String, _ value: String?) {
        let d = UserDefaults.standard
        guard let value, value.count >= 2 else { d.removeObject(forKey: key); return }
        let body = String(value.dropFirst(2))
        switch value.prefix(2) {
        case "j:": d.set(Data(body.utf8), forKey: key)
        case "s:": d.set(body, forKey: key)
        case "b:": d.set(body == "true", forKey: key)
        case "n:": if let i = Int(body) { d.set(i, forKey: key) } else if let x = Double(body) { d.set(x, forKey: key) }
        default: break
        }
    }

    // MARK: Files

    struct SyncLedger: Codable {
        var folder: String            // the folder these entries belong to
        var updated: Double = 0       // when this Mac last changed something
        var entries: [String: SyncEntry] = [:]
    }

    private static var ledgerURL: URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!
            .appendingPathComponent("sync-ledger.json")
    }

    private func loadSyncLedger() -> SyncLedger {
        if let cached = syncLedgerCache { return cached }
        let ledger = (try? Data(contentsOf: Self.ledgerURL)).flatMap { try? JSONDecoder().decode(SyncLedger.self, from: $0) }
            ?? SyncLedger(folder: "")
        syncLedgerCache = ledger
        return ledger
    }

    private func saveSyncLedger(_ ledger: SyncLedger) {
        guard ledger.entries != syncLedgerCache?.entries || ledger.folder != syncLedgerCache?.folder
              || !FileManager.default.fileExists(atPath: Self.ledgerURL.path) else { syncLedgerCache = ledger; return }
        syncLedgerCache = ledger
        if let data = try? JSONEncoder().encode(ledger) { try? data.write(to: Self.ledgerURL, options: .atomic) }
    }

    private func writeOwnSyncFile(_ ledger: SyncLedger) {
        let file = SyncDeviceFile(device: Self.syncDeviceID, name: Self.syncDeviceName, updated: ledger.updated, entries: ledger.entries)
        let enc = JSONEncoder()
        enc.outputFormatting = [.sortedKeys]
        guard let data = try? enc.encode(file) else { return }
        let url = ownSyncFile
        Self.syncWriteQueue.async {
            try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            var coordError: NSError?
            var writeError: Error?
            // Coordinated, so iCloud Drive and other file providers see a clean replacement.
            NSFileCoordinator().coordinate(writingItemAt: url, options: .forReplacing, error: &coordError) { u in
                do { try data.write(to: u, options: .atomic) } catch { writeError = error }
            }
            let problem = (writeError ?? coordError).map { "Couldn't write this Mac's sync file: \($0.localizedDescription)" }
            DispatchQueue.main.async { [weak self] in self?.syncProblem = problem }
            if let problem { syncLog.error("\(problem, privacy: .public)") }
        }
    }
    private static let syncWriteQueue = DispatchQueue(label: "sync-write", qos: .utility)

    /// The other Macs' files (re-read only when they changed).
    private func readPeerFiles() -> [SyncDeviceFile] {
        let fm = FileManager.default
        let dir = syncFolder(in: downloadFolder)
        let own = Self.syncDeviceID
        var out: [SyncDeviceFile] = []
        var seen = Set<String>()
        let files = (try? fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.contentModificationDateKey], options: .skipsHiddenFiles)) ?? []
        for url in files where url.pathExtension == "json" && url.deletingPathExtension().lastPathComponent != own {
            let name = url.lastPathComponent
            seen.insert(name)
            let modified = (try? url.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
            if let cached = syncPeerCache[name], cached.modified == modified { out.append(cached.file); continue }
            var data: Data?
            var coordError: NSError?
            // Coordinated reading also downloads a file the cloud service hasn't brought down yet.
            NSFileCoordinator().coordinate(readingItemAt: url, options: [], error: &coordError) { u in data = try? Data(contentsOf: u) }
            guard let data, let file = try? JSONDecoder().decode(SyncDeviceFile.self, from: data), file.format == 1 else {
                if let cached = syncPeerCache[name] { out.append(cached.file) }   // half-synced: keep the last good copy
                continue
            }
            syncPeerCache[name] = (modified, file)
            out.append(file)
        }
        for name in syncPeerCache.keys where !seen.contains(name) { syncPeerCache[name] = nil }
        return out
    }

    /// True when another Mac's file appeared, changed or went away since the last read.
    private func peerFilesChanged() -> Bool {
        let fm = FileManager.default
        let dir = syncFolder(in: downloadFolder)
        let own = Self.syncDeviceID + ".json"
        let files = ((try? fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.contentModificationDateKey], options: .skipsHiddenFiles)) ?? [])
            .filter { $0.pathExtension == "json" && $0.lastPathComponent != own }
        if Set(files.map(\.lastPathComponent)) != Set(syncPeerCache.keys) { return true }
        return files.contains { url in
            let modified = (try? url.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
            return syncPeerCache[url.lastPathComponent]?.modified != modified
        }
    }

    /// Other Macs that have synced through a folder (for the prompt when choosing one).
    func syncPeerNames(in root: URL) -> [String] {
        let dir = syncFolder(in: root)
        let own = Self.syncDeviceID
        return ((try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil, options: .skipsHiddenFiles)) ?? [])
            .filter { $0.pathExtension == "json" && $0.deletingPathExtension().lastPathComponent != own }
            .compactMap { url in
                (try? Data(contentsOf: url)).flatMap { try? JSONDecoder().decode(SyncDeviceFile.self, from: $0) }?.name
            }
    }

    /// Drops a Mac that no longer syncs (its file goes to the Trash; what it shared stays).
    func forgetSyncPeer(_ peer: SyncPeer) {
        let url = syncFolder(in: downloadFolder).appendingPathComponent("\(peer.id).json")
        try? FileManager.default.trashItem(at: url, resultingItemURL: nil)
        syncPeerCache["\(peer.id).json"] = nil
        syncPeers.removeAll { $0.id == peer.id }
    }

    /// The question asked after choosing a folder other devices already sync through (nil: nothing to ask).
    func joinSyncQuestion() -> (title: String, message: String)? {
        guard !syncEnabled else { return nil }
        let names = syncPeerNames(in: downloadFolder)
        guard !names.isEmpty else { return nil }
        return ("Sync with \(ListFormatter.localizedString(byJoining: names))?",
                "This folder is already synced with another device. Turn on sync so your Collections, labels, reading list, Come back later / Dismissed and settings are the same on both.\n\nThe first time, the two devices' Collections are combined; where both have a different setting, the other device's is kept.")
    }

    #if os(macOS)
    /// After choosing a folder another Mac syncs through: offer to sync this Mac too.
    func offerToJoinSync() {
        guard let q = joinSyncQuestion() else { return }
        let alert = NSAlert()
        alert.messageText = q.title
        alert.informativeText = q.message
        alert.addButton(withTitle: "Turn On Sync")
        alert.addButton(withTitle: "Not Now")
        if alert.runModal() == .alertFirstButtonReturn { setSyncEnabled(true) }
    }
    #endif
}
