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

    func sortLabels() {
        labels = Self.sortedLabels(labels)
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
        for p in papers + allPubmedPapers + allBioRxivPapers + allMedRxivPapers + allArXivPapers where collected[p.id] == nil && isSaved(p) {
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
        removeLabelAliases(of: p)
        if let file = savedFile(for: p) { try? FileManager.default.trashItem(at: file, resultingItemURL: nil) }
    }

    /// Removes the aliases to the paper's PDF from every label folder in Collections/.
    func removeLabelAliases(of p: Paper) {
        let name = p.suggestedFileName
        for label in labels {
            let link = labelFolder(label).appendingPathComponent(name)
            if isShortcut(link) { try? FileManager.default.removeItem(at: link) }
        }
    }

    /// Called after a PDF lands in Papers/: the paper joins Collections and gets aliases for its labels.
    func didSave(_ p: Paper) {
        addToCollection(p)
        for label in labels(of: p) { makeShortcut(to: p.suggestedFileName, in: labelFolder(label)) }
    }

    // MARK: Labels

    /// A label can sit inside others: "People:Vamsi Mootha" is the label Vamsi Mootha in the group
    /// People, and on disk it is the folder Collections/People/Vamsi Mootha/. Every group is a label too
    /// (kept in `labels`), so a paper can also be labelled People directly. Filtering by a group shows
    /// the papers in it and in everything under it; its folder holds aliases only for its own papers,
    /// with a subfolder for each label inside it.
    nonisolated static let labelSeparator = ":"

    /// "ETC:OxPhos:Complex-I" → ["ETC", "OxPhos", "Complex-I"].
    nonisolated static func labelParts(_ label: String) -> [String] {
        label.split(separator: ":", omittingEmptySubsequences: true).map(String.init)
    }
    /// The last part: "Complex-I".
    nonisolated static func labelLeaf(_ label: String) -> String { labelParts(label).last ?? label }
    /// The group it is in: "ETC:OxPhos", or nil at the top level.
    nonisolated static func labelParent(_ label: String) -> String? {
        let parts = labelParts(label)
        return parts.count > 1 ? parts.dropLast().joined(separator: labelSeparator) : nil
    }
    nonisolated static func labelDepth(_ label: String) -> Int { max(0, labelParts(label).count - 1) }
    /// The groups above it: "ETC", "ETC:OxPhos" for "ETC:OxPhos:Complex-I".
    nonisolated static func labelAncestors(_ label: String) -> [String] {
        let parts = labelParts(label)
        guard parts.count > 1 else { return [] }
        return (1..<parts.count).map { parts.prefix($0).joined(separator: labelSeparator) }
    }
    /// The label itself or anything under it.
    nonisolated static func isLabel(_ label: String, inside group: String) -> Bool {
        label == group || label.hasPrefix(group + labelSeparator)
    }
    private nonisolated static func isLabelIgnoringCase(_ label: String, inside group: String) -> Bool {
        let l = label.lowercased(), g = group.lowercased()
        return l == g || l.hasPrefix(g + labelSeparator)
    }

    /// Labels with every group above them, in tree order (a group, then what's inside it).
    nonisolated static func sortedLabels(_ list: some Sequence<String>) -> [String] {
        var all = Set<String>()
        for l in list { all.insert(l); all.formUnion(labelAncestors(l)) }
        return all.sorted { a, b in
            let pa = labelParts(a), pb = labelParts(b)
            for (x, y) in zip(pa, pb) where x != y {
                let order = x.localizedStandardCompare(y)
                if order != .orderedSame { return order == .orderedAscending }
                return x < y
            }
            return pa.count < pb.count
        }
    }

    /// A safe label path: each part made safe like a single label, empty parts dropped.
    nonisolated static func cleanLabelPath(_ raw: String) -> String? {
        let parts = raw.split(separator: ":", omittingEmptySubsequences: true).compactMap { cleanLabel(String($0)) }
        return parts.isEmpty ? nil : parts.joined(separator: labelSeparator)
    }

    /// Uses the spelling of existing groups and labels that differ only in case ("people:x" → "People:x").
    /// Labels inside `excluding` don't count (they are the ones being renamed).
    private func canonicalLabel(_ path: String, excluding: String? = nil) -> String {
        var out: [String] = []
        for part in Self.labelParts(path) {
            let candidate = (out + [part]).joined(separator: Self.labelSeparator)
            let match = labels.first { label in
                label.caseInsensitiveCompare(candidate) == .orderedSame && !(excluding.map { Self.isLabel(label, inside: $0) } ?? false)
            }
            out.append(match.map(Self.labelLeaf) ?? part)
        }
        return out.joined(separator: Self.labelSeparator)
    }

    /// The labels directly inside a group (nil: the top-level labels).
    func sublabels(of group: String?) -> [String] {
        labels.filter { Self.labelParent($0) == group }
    }

    func hasSublabels(_ label: String) -> Bool { labels.contains { $0.hasPrefix(label + Self.labelSeparator) } }

    /// Every label under this one (not the label itself).
    func allSublabels(of label: String) -> [String] { labels.filter { $0.hasPrefix(label + Self.labelSeparator) } }

    func labelFolder(_ label: String) -> URL {
        Self.labelParts(label).reduce(collectionsFolder) { $0.appendingPathComponent($1, isDirectory: true) }
    }

    /// Rewrites Collections/ from the labels: one folder per label (nested for groups), an alias for
    /// each saved paper in it. Stale aliases are removed; anything else in the folders is left alone.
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

    /// True when the paper has the label or one inside it (what a group filter shows).
    func paper(_ p: Paper, isIn label: String) -> Bool {
        let id = labelID(p)
        return labels.contains { Self.isLabel($0, inside: label) && labelMembers[$0]?.contains(id) == true }
    }

    /// Collected papers with the label itself (saved or not), newest first.
    func papers(withLabel label: String) -> [Paper] {
        let ids = labelMembers[label] ?? []
        return allCollected.filter { ids.contains($0.id) }
    }

    /// Collected papers with the label or any label inside it, newest first.
    func papers(inLabel label: String) -> [Paper] {
        var ids = Set<String>()
        for l in labels where Self.isLabel(l, inside: label) { ids.formUnion(labelMembers[l] ?? []) }
        return allCollected.filter { ids.contains($0.id) }
    }

    /// A safe folder name for a label, or nil if nothing usable is left.
    nonisolated static func cleanLabel(_ raw: String) -> String? {
        var s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: "/", with: "-")
            .replacingOccurrences(of: ":", with: "-")
        while s.hasPrefix(".") { s.removeFirst() }
        s = s.trimmingCharacters(in: .whitespaces)
        return s.isEmpty ? nil : String(s.prefix(60))
    }

    /// Creates a label ("People:Vamsi Mootha" makes the group People too). Returns its name, reusing an
    /// existing one that differs only in case.
    @discardableResult
    func createLabel(_ raw: String) -> String? {
        guard let clean = Self.cleanLabelPath(raw) else { return nil }
        let name = canonicalLabel(clean)
        if labels.contains(name) { return name }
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

    /// Renames a label, or moves it by giving a different path ("Complex-I" → "OxPhos:Complex-I", or
    /// back to "Complex-I" to take it out of the group). Labels inside it move with it. Renaming onto
    /// an existing label merges the two.
    func renameLabel(_ old: String, to raw: String) {
        guard let new = Self.cleanLabelPath(raw) else { return }
        let parent = Self.labelParent(old)
        guard moveLabel(old, to: new) else { return }
        pruneEmptyGroups(from: parent)
        finishLabelChanges()
    }

    /// Puts labels into a group: with group "ETC", OxPhos:Complex-I becomes ETC:OxPhos:Complex-I.
    /// A label whose group is also chosen moves along with that group.
    func groupLabels(_ chosen: [String], under rawGroup: String) {
        guard let group = Self.cleanLabelPath(rawGroup).map({ canonicalLabel($0) }) else { return }
        let set = Set(chosen)
        let tops = chosen.filter { l in !Self.labelAncestors(l).contains(where: set.contains) }
        var oldParents: [String] = []
        for l in tops where moveLabel(l, to: group + Self.labelSeparator + l) {
            if let p = Self.labelParent(l) { oldParents.append(p) }
        }
        if !labels.contains(group) { labels.append(group) }   // an empty group still shows
        for p in oldParents { pruneEmptyGroups(from: p) }
        finishLabelChanges()
    }

    /// Takes the labels out of a group, one level up (ETC:OxPhos → OxPhos). The group goes too unless
    /// papers have it as a label of its own.
    func ungroupLabel(_ group: String) {
        let parent = Self.labelParent(group)
        for child in sublabels(of: group) {
            let leaf = Self.labelLeaf(child)
            _ = moveLabel(child, to: parent.map { $0 + Self.labelSeparator + leaf } ?? leaf)
        }
        if (labelMembers[group] ?? []).isEmpty, !hasSublabels(group) {
            labels.removeAll { $0 == group }
            labelMembers[group] = nil
            clearLabelFolder(labelFolder(group))
        }
        finishLabelChanges()
    }

    /// Moves `old` and everything inside it to `newPath`, merging into labels that already exist.
    /// Changes the model and the folders; the caller stores. Returns false if nothing moved.
    private func moveLabel(_ old: String, to newPath: String) -> Bool {
        let new = canonicalLabel(newPath, excluding: old)
        guard new != old, labels.contains(old) else { return false }
        let caseOnly = new.caseInsensitiveCompare(old) == .orderedSame
        // A label can't go inside itself.
        guard caseOnly || !Self.isLabelIgnoringCase(new, inside: old) else { return false }

        let subtree = labels.filter { Self.isLabel($0, inside: old) }
        let others = labels.filter { !Self.isLabel($0, inside: old) }
        var moved: [String: Set<String>] = [:]
        var renamed: [String] = []
        for from in subtree {
            let to = new + from.dropFirst(old.count)
            let target = others.first { $0.caseInsensitiveCompare(to) == .orderedSame } ?? to
            moved[target, default: []].formUnion(labelMembers[from] ?? [])
            renamed.append(target)
        }
        for from in subtree { labelMembers[from] = nil }
        for (target, ids) in moved { labelMembers[target, default: []].formUnion(ids) }
        labels = others + renamed

        // Folders: move the label's folder (with its subfolders) to the new place.
        let fm = FileManager.default
        let src = labelFolder(old), dst = labelFolder(new)
        if fm.fileExists(atPath: src.path) {
            try? fm.createDirectory(at: dst.deletingLastPathComponent(), withIntermediateDirectories: true)
            if caseOnly {
                // Case-only rename on a case-insensitive disk: go through a temporary name.
                let temp = src.deletingLastPathComponent().appendingPathComponent(src.lastPathComponent + " (renaming)")
                try? fm.moveItem(at: src, to: temp)
                try? fm.moveItem(at: temp, to: dst)
            } else if !fm.fileExists(atPath: dst.path) {
                try? fm.moveItem(at: src, to: dst)
            } else {
                merge(src, into: dst)
                if fm.fileExists(atPath: src.path) { clearLabelFolder(src) }   // left: duplicate aliases
            }
            removeEmptyFolders(above: src)
        }
        return true
    }

    /// Groups left with no papers and nothing inside them after a move (walking up from `group`)
    /// are removed, so moving the last label out of a group doesn't leave it behind.
    private func pruneEmptyGroups(from group: String?) {
        var g = group
        while let current = g, labels.contains(current), (labelMembers[current] ?? []).isEmpty, !hasSublabels(current) {
            labels.removeAll { $0 == current }
            labelMembers[current] = nil
            clearLabelFolder(labelFolder(current))
            g = Self.labelParent(current)
        }
    }

    private func finishLabelChanges() {
        sortLabels()
        storeCollection()
        refreshLabels()
    }

    /// Removes a label, and the labels inside it, from every paper. Papers stay in Collections and
    /// PDFs stay in Papers/; only the aliases go. Anything else the user put in the folders goes to
    /// the Trash with them.
    func deleteLabel(_ label: String) {
        let gone = labels.filter { Self.isLabel($0, inside: label) }
        labels.removeAll { gone.contains($0) }
        for l in gone { labelMembers[l] = nil }
        storeCollection()
        clearLabelFolder(labelFolder(label))
    }

    /// Deletes a label folder: aliases and .DS_Store go, then empty folders (deepest first). If the
    /// user left their own files in it, what's left goes to the Trash instead.
    private func clearLabelFolder(_ folder: URL) {
        let fm = FileManager.default
        guard isDirectory(folder) else { return }
        for item in (try? fm.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? [] {
            if isShortcut(item) || item.lastPathComponent == ".DS_Store" { try? fm.removeItem(at: item) }
            else if isDirectory(item) { clearLabelFolder(item) }
        }
        if ((try? fm.contentsOfDirectory(atPath: folder.path)) ?? []).isEmpty {
            try? fm.removeItem(at: folder)
        } else {
            try? fm.trashItem(at: folder, resultingItemURL: nil)
        }
        removeEmptyFolders(above: folder)
    }

    /// Removes folders above `url` (up to Collections/) that are empty but for .DS_Store and are not a label.
    private func removeEmptyFolders(above url: URL) {
        let fm = FileManager.default
        var dir = url.deletingLastPathComponent().standardizedFileURL
        let root = collectionsFolder.standardizedFileURL.path
        while dir.path.hasPrefix(root + "/") {
            let rel = String(dir.path.dropFirst(root.count + 1)).replacingOccurrences(of: "/", with: Self.labelSeparator)
            let names = (try? fm.contentsOfDirectory(atPath: dir.path)) ?? []
            guard !labels.contains(rel), names.allSatisfy({ $0 == ".DS_Store" }) else { return }
            try? fm.removeItem(at: dir)
            dir = dir.deletingLastPathComponent()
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
