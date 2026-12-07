import Foundation
import os

private let layoutLog = Logger(subsystem: "com.weeklypapers.app", category: "Folder")

/// Collections, Saved and labels.
///
/// - Collections: papers you marked for your personal collection (any week). Stored in
///   Application Support/collection.json with their details and labels.
/// - Saved: the collected papers whose PDF is in Papers/. Saving a paper adds it to Collections.
/// - Labels: any number per collected paper, kept in collection.json. For saved papers the app also
///   mirrors them on disk: Collections/<Label>/ holds a Finder alias to the PDF in Papers/. Aliases, not
///   symlinks, because cloud-sync apps such as Google Drive refuse symlinks. The app is the source of
///   truth; the folders are rewritten from it.
extension Library {

    private struct CollectionFile: Codable {
        var papers: [Paper] = []
        var labels: [String] = []
        var members: [String: [String]] = [:]   // label → paper ids
        var removing: [String: Date]? = nil     // ✕ in Collections → when (optional: older files lack it)
        var added: [String: Date]? = nil        // paper id → when it joined Collections (older files lack it)
    }

    private var appSupport: URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!
    }
    private var collectionURL: URL { appSupport.appendingPathComponent("collection.json") }

    // MARK: Load / store

    func loadCollection() {
        if let data = try? Data(contentsOf: collectionURL),
           let file = try? JSONDecoder().decode(CollectionFile.self, from: data) {
            collected = Dictionary(file.papers.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
            labels = file.labels
            labelMembers = file.members.mapValues(Set.init)
            collectionRemovals = file.removing ?? [:]
            collectionAdded = file.added ?? [:]
            if datePapersWithoutAddedDate() { storeCollection() }
            sortLabels()
            purgeExpiredRemovals()
            return
        }
        migrateFromSavedList()
    }

    func storeCollection() {
        // Papers new to Collections get today's date; removed ones lose theirs.
        for id in collected.keys where collectionAdded[id] == nil { collectionAdded[id] = .now }
        for id in collectionAdded.keys where collected[id] == nil { collectionAdded[id] = nil }
        let file = CollectionFile(papers: Array(collected.values), labels: labels,
                                  members: labelMembers.mapValues { Array($0).sorted() }, removing: collectionRemovals,
                                  added: collectionAdded)
        try? JSONEncoder().encode(file).write(to: collectionURL, options: .atomic)
        scheduleBackup()
        scheduleCitationSync()   // keep Citations/citations.json in step with Collections
        syncReadingListLabels()  // labels show on the reading list and choose the widget's papers
    }

    /// First run of this version: every saved paper joins Collections, and the label folders in
    /// the label folder become labels.
    private func migrateFromSavedList() {
        let old = appSupport.appendingPathComponent("saved-papers.json")
        if let data = try? Data(contentsOf: old), let list = try? JSONDecoder().decode([Paper].self, from: data) {
            collected = Dictionary(list.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        }
        let byName = Dictionary(collected.values.map { ($0.suggestedFileName, $0.id) }, uniquingKeysWith: { a, _ in a })
        let fm = FileManager.default
        let dirs = (try? fm.contentsOfDirectory(at: collectionsFolder, includingPropertiesForKeys: [.isDirectoryKey], options: .skipsHiddenFiles)) ?? []
        for dir in dirs where (try? dir.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) == true {
            let names = (try? fm.contentsOfDirectory(atPath: dir.path)) ?? []
            labels.append(dir.lastPathComponent)
            labelMembers[dir.lastPathComponent] = Set(names.compactMap { byName[$0] })
        }
        sortLabels()
        storeCollection()
    }

    /// Papers collected before dates were kept: use when the PDF was saved, otherwise the
    /// publication date, so they keep a sensible place below newly added papers.
    private func datePapersWithoutAddedDate() -> Bool {
        var changed = false
        let f = DateFormatter(); f.locale = Locale(identifier: "en_US_POSIX"); f.dateFormat = "yyyy-MM-dd"
        for p in collected.values where collectionAdded[p.id] == nil {
            let saved = savedFile(for: p).flatMap { try? $0.resourceValues(forKeys: [.creationDateKey]).creationDate }
            collectionAdded[p.id] = saved ?? f.date(from: String(p.date.prefix(10))) ?? .distantPast
            changed = true
        }
        return changed
    }

    private func sortLabels() {
        labels = Array(Set(labels)).sorted { $0.localizedStandardCompare($1) == .orderedAscending }
    }

    // MARK: Collections

    // MARK: Same paper, different source

    func indexCollected() {
        var byPMID: [String: String] = [:], byDOI: [String: String] = [:]
        for p in collected.values {
            if let pmid = p.knownPMID { byPMID[pmid] = p.id }
            if !p.doi.isEmpty { byDOI[p.doi.lowercased()] = p.id }   // hand-added papers may have no DOI
        }
        collectedByPMID = byPMID
        collectedByDOI = byDOI
    }

    /// The copy in Collections of this paper, matched by id, PMID or DOI.
    func collectedVersion(of p: Paper) -> Paper? {
        if let c = collected[p.id] { return c }
        if let pmid = p.knownPMID, let id = collectedByPMID[pmid], let c = collected[id] { return c }
        if !p.doi.isEmpty, let id = collectedByDOI[p.doi.lowercased()], let c = collected[id] { return c }
        return nil
    }

    /// The id labels are stored under: the collected copy's, if there is one.
    private func labelID(_ p: Paper) -> String { collectedVersion(of: p)?.id ?? p.id }

    func isCollected(_ p: Paper) -> Bool { collectedVersion(of: p) != nil }

    /// Adds a paper to Collections unless it's already there (same id, PMID or DOI).
    func addToCollection(_ p: Paper) {
        if let existing = collectedVersion(of: p) {
            // Already collected: just remember a PMID we didn't know yet.
            if existing.knownPMID == nil, let pmid = p.knownPMID { collected[existing.id]?.pmid = pmid; storeCollection() }
            return
        }
        var p = p
        if p.pmid == nil { p.pmid = p.knownPMID }
        collected[p.id] = p
        storeCollection()
        if p.knownPMID == nil { Task { await backfillPMIDs() } }
    }

    // MARK: ✕ in Collections (removed after a week)

    static let removalGrace: TimeInterval = 7 * 86400

    /// Marked with ✕ in Collections: waiting, dimmed, to be removed.
    func isRemoving(_ p: Paper) -> Bool { collectionRemovals[collectedVersion(of: p)?.id ?? p.id] != nil }

    /// Whole days left before a ✕'d paper is removed.
    func daysUntilRemoved(_ p: Paper) -> Int {
        guard let date = collectionRemovals[collectedVersion(of: p)?.id ?? p.id] else { return 0 }
        let left = date.addingTimeInterval(Self.removalGrace).timeIntervalSinceNow
        return max(0, Int((left / 86400).rounded(.up)))
    }

    /// ✕ / ↩ in Collections.
    func toggleRemoving(_ p: Paper) {
        guard let id = collectedVersion(of: p)?.id else { return }
        if collectionRemovals.removeValue(forKey: id) == nil { collectionRemovals[id] = .now }
        storeCollection()
    }

    /// Papers ✕'d more than a week ago leave Collections (a saved PDF goes to the Trash, as with
    /// Remove from Collections). Run at launch and on refresh.
    func purgeExpiredRemovals() {
        let expired = collectionRemovals.filter { $0.value.addingTimeInterval(Self.removalGrace) < .now }.map(\.key)
        for id in expired {
            if let p = collected[id] { removeFromCollection(p) } else { collectionRemovals[id] = nil }
        }
        if !expired.isEmpty { storeCollection() }
    }

    /// Takes a paper out of Collections. A saved paper's PDF goes to the Trash too (Saved is part of Collections).
    func removeFromCollection(_ p: Paper) {
        let p = collectedVersion(of: p) ?? p
        if isSaved(p) { unsave(p) }
        trashSupplements(of: p)
        collectionRemovals[p.id] = nil
        if readingList.contains(where: { $0.id == p.id }) { removeFromReadingList(p.id) }
        collected[p.id] = nil
        for label in labels { labelMembers[label]?.remove(p.id) }
        storeCollection()
    }

    /// Looks up PMIDs (by DOI, via Europe PMC) for collected papers that don't have one yet. Papers
    /// too new for PubMed are tried again at the next launch.
    func backfillPMIDs() async {
        let missing = collected.values.filter { $0.knownPMID == nil && !$0.doi.isEmpty && !pmidLookupTried.contains($0.id) }
        guard !missing.isEmpty else { return }
        pmidLookupTried.formUnion(missing.map(\.id))
        guard let found = try? await PubMedClient().pmids(forDOIs: missing.map { $0.doi.lowercased() }), !found.isEmpty else { return }
        for p in missing { if let pmid = found[p.doi.lowercased()] { collected[p.id]?.pmid = pmid } }
        storeCollection()
    }

    /// Papers saved before Collections existed: pick them up from the current issues and PubMed results.
    func adoptSavedFromCurrent() {
        var changed = false
        for p in papers + allPubmedPapers + allBioRxivPapers where collected[p.id] == nil && isSaved(p) {
            collected[p.id] = p
            changed = true
        }
        if changed { storeCollection() }
    }

    /// Everything in Collections, most recently added first (publication date breaks ties).
    var allCollected: [Paper] {
        collected.values.sorted { a, b in
            let da = collectionAdded[a.id] ?? .distantPast, db = collectionAdded[b.id] ?? .distantPast
            return da != db ? da > db : a.date > b.date
        }
    }

    /// Collected papers whose PDF is in Papers/, most recently added first.
    var allSavedPapers: [Paper] { allCollected.filter { isSaved($0) } }

    /// "Remove from Saved": moves the PDF to the Trash (recoverable) and removes its aliases.
    /// The paper stays in Collections with its labels.
    func unsave(_ p: Paper) {
        let fm = FileManager.default
        let name = p.suggestedFileName
        for label in labels {
            let link = labelFolder(label).appendingPathComponent(name)
            if isShortcut(link) { try? fm.removeItem(at: link) }
        }
        if let file = savedFile(for: p) { try? fm.trashItem(at: file, resultingItemURL: nil) }
    }

    /// Called after a PDF lands in Papers/: the paper joins Collections and gets aliases for its labels.
    func didSave(_ p: Paper) {
        addToCollection(p)
        for label in labels(of: p) { makeShortcut(to: p.suggestedFileName, in: labelFolder(label)) }
    }

    // MARK: Labels

    func labelFolder(_ label: String) -> URL { collectionsFolder.appendingPathComponent(label, isDirectory: true) }

    /// Rewrites Collections/ from the labels: one folder per label, an alias for each saved paper in it.
    /// Stale aliases are removed; anything else in the folders is left alone.
    func refreshLabels() {
        let fm = FileManager.default
        for label in labels {
            let folder = labelFolder(label)
            try? fm.createDirectory(at: folder, withIntermediateDirectories: true)
            let wanted = Set(papers(withLabel: label).filter { isSaved($0) }.map(\.suggestedFileName))
            let present = Set((try? fm.contentsOfDirectory(atPath: folder.path)) ?? [])
            for name in present where !wanted.contains(name) {
                let item = folder.appendingPathComponent(name)
                if isShortcut(item) { try? fm.removeItem(at: item) }
            }
            for name in wanted {
                let item = folder.appendingPathComponent(name)
                if isSymlink(item) { try? fm.removeItem(at: item) }   // older versions made symlinks
                if !fm.fileExists(atPath: item.path) { makeShortcut(to: name, in: folder) }
            }
        }
    }

    func labels(of p: Paper) -> [String] {
        let id = labelID(p)
        return labels.filter { labelMembers[$0]?.contains(id) == true }
    }

    /// Collected papers with the label (saved or not), newest first.
    func papers(withLabel label: String) -> [Paper] {
        let ids = labelMembers[label] ?? []
        return allCollected.filter { ids.contains($0.id) }
    }

    /// A safe folder name for a label, or nil if nothing usable is left.
    static func cleanLabel(_ raw: String) -> String? {
        var s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: "/", with: "-")
            .replacingOccurrences(of: ":", with: "-")
        while s.hasPrefix(".") { s.removeFirst() }
        s = s.trimmingCharacters(in: .whitespaces)
        return s.isEmpty ? nil : String(s.prefix(60))
    }

    /// Creates a label. Returns its name, reusing an existing one that differs only in case.
    @discardableResult
    func createLabel(_ raw: String) -> String? {
        guard let name = Self.cleanLabel(raw) else { return nil }
        if let existing = labels.first(where: { $0.caseInsensitiveCompare(name) == .orderedSame }) { return existing }
        labels.append(name)
        sortLabels()
        storeCollection()
        try? FileManager.default.createDirectory(at: labelFolder(name), withIntermediateDirectories: true)
        return name
    }

    func hasLabel(_ p: Paper, _ label: String) -> Bool {
        labelMembers[label]?.contains(labelID(p)) == true
    }

    /// Adds or removes a label. Labelling a paper adds it to Collections.
    func setLabel(_ label: String, on p: Paper, _ on: Bool) {
        let fm = FileManager.default
        let name = p.suggestedFileName
        let link = labelFolder(label).appendingPathComponent(name)
        if on {
            addToCollection(p)
            labelMembers[label, default: []].insert(labelID(p))
            if isSaved(p) {
                try? fm.createDirectory(at: labelFolder(label), withIntermediateDirectories: true)
                if !fm.fileExists(atPath: link.path) { makeShortcut(to: name, in: labelFolder(label)) }
            }
        } else {
            labelMembers[label]?.remove(labelID(p))
            if isShortcut(link) { try? fm.removeItem(at: link) }
        }
        storeCollection()
    }

    func renameLabel(_ old: String, to raw: String) {
        guard let new = Self.cleanLabel(raw), new != old else { return }
        let fm = FileManager.default
        if let target = labels.first(where: { $0 != old && $0.caseInsensitiveCompare(new) == .orderedSame }) {
            // Merge into the existing label.
            labelMembers[target, default: []].formUnion(labelMembers[old] ?? [])
            deleteLabel(old)
            refreshLabels()
            storeCollection()
            return
        }
        if old.caseInsensitiveCompare(new) == .orderedSame {
            // Case-only rename on a case-insensitive disk: go through a temporary name.
            let temp = labelFolder(old + " (renaming)")
            try? fm.moveItem(at: labelFolder(old), to: temp)
            try? fm.moveItem(at: temp, to: labelFolder(new))
        } else {
            try? fm.moveItem(at: labelFolder(old), to: labelFolder(new))
        }
        labels = labels.map { $0 == old ? new : $0 }
        labelMembers[new] = labelMembers.removeValue(forKey: old)
        sortLabels()
        storeCollection()
        refreshLabels()
    }

    /// Removes a label from every paper. Papers stay in Collections and PDFs stay in Papers/; only the
    /// aliases go. Anything else the user put in the folder goes to the Trash with it.
    func deleteLabel(_ label: String) {
        labels.removeAll { $0 == label }
        labelMembers[label] = nil
        storeCollection()
        let fm = FileManager.default
        let folder = labelFolder(label)
        for name in (try? fm.contentsOfDirectory(atPath: folder.path)) ?? [] {
            let item = folder.appendingPathComponent(name)
            if isShortcut(item) || name == ".DS_Store" { try? fm.removeItem(at: item) }
        }
        if ((try? fm.contentsOfDirectory(atPath: folder.path)) ?? []).isEmpty {
            try? fm.removeItem(at: folder)
        } else {
            try? fm.trashItem(at: folder, resultingItemURL: nil)
        }
    }

    // MARK: Folder layout migrations

    /// Folder names over time:
    ///   v1  files/ (saved PDFs and label folders)
    ///   v2  saved/ (PDFs) + files/ → Papers/ (label folders)
    ///   v3  Papers/ (PDFs) + Collections/ (label folders)   ← current
    /// Brings `root` to v3. A marker in .weeklypapers/ records that it's done, so a v3 Papers/ that
    /// happens to have no PDFs yet is never mistaken for an old label folder. Aliases in the label
    /// folders are dropped here; refreshLabels (called right after) makes fresh ones into Papers/.
    func migrateFolderLayout(in root: URL) {
        let fm = FileManager.default
        let marker = AppBackup.folder(in: root).appendingPathComponent("layout")
        let done = (try? String(contentsOf: marker, encoding: .utf8))?.trimmingCharacters(in: .whitespacesAndNewlines) == "3"
        let saved = root.appendingPathComponent("saved", isDirectory: true)
        let files = root.appendingPathComponent("files", isDirectory: true)
        let papers = root.appendingPathComponent("Papers", isDirectory: true)
        let collections = root.appendingPathComponent("Collections", isDirectory: true)

        var moved = false
        // 1. The old label folder (Papers/ in v2; v1's files/) becomes Collections/.
        if !done, isDirectory(papers), !holdsPDFs(papers) { merge(papers, into: collections); moved = true }
        if isDirectory(files) { merge(files, into: collections); moved = true }
        // 2. saved/ becomes Papers/ (also later, e.g. when an old private folder is moved in).
        if isDirectory(saved) { merge(saved, into: papers); moved = true }

        if moved {
            for dir in (try? fm.contentsOfDirectory(at: collections, includingPropertiesForKeys: [.isDirectoryKey], options: .skipsHiddenFiles)) ?? []
            where isDirectory(dir) {
                for name in (try? fm.contentsOfDirectory(atPath: dir.path)) ?? [] {
                    let item = dir.appendingPathComponent(name)
                    if isShortcut(item) { try? fm.removeItem(at: item) }
                }
            }
            rewriteNoteLinks(in: root.appendingPathComponent("Notes", isDirectory: true))
            layoutLog.info("Moved folder layout to Papers/ + Collections/ in \(root.path, privacy: .public)")
        }
        if !done, fm.fileExists(atPath: root.path) {
            try? fm.createDirectory(at: marker.deletingLastPathComponent(), withIntermediateDirectories: true)
            try? "3".write(to: marker, atomically: true, encoding: .utf8)
        }
    }

    /// Notes link their PDF as "[[saved/Name.pdf]]"; points those links at Papers/.
    private func rewriteNoteLinks(in notes: URL) {
        let fm = FileManager.default
        guard let walker = fm.enumerator(at: notes, includingPropertiesForKeys: nil) else { return }
        for case let url as URL in walker where url.pathExtension.lowercased() == "md" {
            guard let text = try? String(contentsOf: url, encoding: .utf8), text.contains("[[saved/") else { continue }
            try? text.replacingOccurrences(of: "[[saved/", with: "[[Papers/").write(to: url, atomically: true, encoding: .utf8)
        }
    }

    /// Moves `source` to `dest`, or its items into `dest` when that exists (never overwriting).
    /// The source is removed once nothing but .DS_Store is left in it.
    private func merge(_ source: URL, into dest: URL) {
        let fm = FileManager.default
        if !fm.fileExists(atPath: dest.path) { try? fm.moveItem(at: source, to: dest); return }
        for item in (try? fm.contentsOfDirectory(at: source, includingPropertiesForKeys: nil)) ?? [] {
            let target = dest.appendingPathComponent(item.lastPathComponent)
            if item.lastPathComponent == ".DS_Store" { continue }
            if !fm.fileExists(atPath: target.path) { try? fm.moveItem(at: item, to: target) }
            else if isDirectory(item), isDirectory(target) { merge(item, into: target) }
        }
        if ((try? fm.contentsOfDirectory(atPath: source.path)) ?? []).allSatisfy({ $0 == ".DS_Store" }) { try? fm.removeItem(at: source) }
    }

    private func isDirectory(_ url: URL) -> Bool {
        var isDir: ObjCBool = false
        return FileManager.default.fileExists(atPath: url.path, isDirectory: &isDir) && isDir.boolValue && !isSymlink(url)
    }

    /// True when the folder has real PDFs at its top level (a PDF folder, not a folder of label folders).
    private func holdsPDFs(_ url: URL) -> Bool {
        ((try? FileManager.default.contentsOfDirectory(at: url, includingPropertiesForKeys: nil)) ?? [])
            .contains { $0.pathExtension.lowercased() == "pdf" && !isShortcut($0) }
    }

    /// Earlier versions kept saved PDFs directly in files/ (now Collections/). Moves them to Papers/,
    /// leaving Collections/ with label folders only. (Aliases are rewritten by refreshLabels.)
    func migrateSavedOutOfFiles() {
        let fm = FileManager.default
        let loose = ((try? fm.contentsOfDirectory(at: collectionsFolder, includingPropertiesForKeys: [.isRegularFileKey, .isAliasFileKey])) ?? [])
            .filter { $0.pathExtension.lowercased() == "pdf" && !isShortcut($0) }
        guard !loose.isEmpty else { return }
        try? fm.createDirectory(at: papersFolder, withIntermediateDirectories: true)
        for file in loose {
            let dest = papersFolder.appendingPathComponent(file.lastPathComponent)
            if fm.fileExists(atPath: dest.path) { try? fm.trashItem(at: file, resultingItemURL: nil) }   // already there
            else { try? fm.moveItem(at: file, to: dest) }
        }
        // Old aliases point into Collections/; drop them so refreshLabels makes new ones into Papers/.
        let dirs = (try? fm.contentsOfDirectory(at: collectionsFolder, includingPropertiesForKeys: [.isDirectoryKey], options: .skipsHiddenFiles)) ?? []
        for dir in dirs where (try? dir.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) == true {
            for name in (try? fm.contentsOfDirectory(atPath: dir.path)) ?? [] {
                let item = dir.appendingPathComponent(name)
                if isShortcut(item) { try? fm.removeItem(at: item); makeShortcut(to: name, in: dir) }
            }
        }
    }

    // MARK: Aliases

    /// Writes a Finder alias named like the PDF, pointing at Papers/<name>.
    private func makeShortcut(to name: String, in folder: URL) {
        let target = papersFolder.appendingPathComponent(name)
        guard let data = try? target.bookmarkData(options: .suitableForBookmarkFile, includingResourceValuesForKeys: nil, relativeTo: nil)
        else { return }
        try? URL.writeBookmarkData(data, to: folder.appendingPathComponent(name))
    }

    /// An alias or symlink (never a real PDF someone put in the folder).
    private func isShortcut(_ url: URL) -> Bool {
        if isSymlink(url) { return true }
        return (try? url.resourceValues(forKeys: [.isAliasFileKey]).isAliasFile) == true
    }

    private func isSymlink(_ url: URL) -> Bool {
        (try? FileManager.default.destinationOfSymbolicLink(atPath: url.path)) != nil
    }
}
