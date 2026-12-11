#if os(macOS)
import AppKit
#else
import UIKit
#endif
import os

private let log = Logger(subsystem: "com.weeklypapers.app", category: "FullIssues")

/// A Cell "Download full issue" bundle kept in the app's temporary Full issues folder.
struct FullIssueBundle: Identifiable, Hashable {
    let url: URL
    let importedOn: Date
    let pdfCount: Int
    let bytes: Int64
    var id: URL { url }
    var name: String { String(url.lastPathComponent.dropFirst(11)) }   // drop the "yyyy-MM-dd " import stamp
    var deletesOn: Date { importedOn.addingTimeInterval(Library.fullIssueRetention) }
}

/// Cell lets subscribers download a whole issue as a ZIP of per-paper PDFs ("Cell Press_20261127",
/// files named after the first 50 characters of each title). The download happens in the user's
/// browser; the app moves it from Downloads into a temporary folder, matches the PDFs to papers by
/// title, opens papers from there, and deletes bundles after 30 days. They live in <Save to>/tmp/Full
/// issues; "Save file" copies a paper into <Save to>/files, which is kept.
extension Library {
    static let fullIssueRetention: TimeInterval = 30 * 86400
    private static let bundlePrefix = "Cell Press_"

    /// <Save to>/tmp/Full issues
    var fullIssuesFolder: URL {
        let dir = tmpFolder.appendingPathComponent("Full issues", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    /// Full issues used to live in the app's Application Support folder; move them into tmp/.
    func migrateOldFullIssues() {
        let fm = FileManager.default
        let old = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!
            .appendingPathComponent("Full issues", isDirectory: true)
        log.info("Save to: \(self.downloadFolder.path, privacy: .public); full issues in \(self.fullIssuesFolder.path, privacy: .public)")
        guard let bundles = try? fm.contentsOfDirectory(at: old, includingPropertiesForKeys: nil) else { return }
        for bundle in bundles {
            let dest = fullIssuesFolder.appendingPathComponent(bundle.lastPathComponent, isDirectory: true)
            if !fm.fileExists(atPath: dest.path) {
                do { try fm.moveItem(at: bundle, to: dest); log.info("Moved full issue \(bundle.lastPathComponent, privacy: .public) into tmp") }
                catch { log.error("Couldn't move full issue: \(error.localizedDescription, privacy: .public)") }
            }
        }
        if ((try? fm.contentsOfDirectory(atPath: old.path)) ?? []).isEmpty { try? fm.removeItem(at: old) }
    }

    /// The PDF of a paper inside a saved full issue, if there is one.
    func fullIssueFile(for p: Paper) -> URL? {
        guard let url = fullIssueFiles[p.id], FileManager.default.fileExists(atPath: url.path) else { return nil }
        return url
    }

    /// The Cell issue page, where "Download full issue" is.
    var cellIssuePage: URL {
        issues[.cell]?.tocPageURL ?? URL(string: "https://www.cell.com/cell/current")!
    }

    static let fullIssueWatchDuration: TimeInterval = 5 * 60

    /// "Get full issue": opens Cell's issue page in the browser and watches Downloads for the
    /// download for up to 5 minutes. Only a "Cell Press_…" folder or ZIP that appears after this
    /// click is taken; the watch stops as soon as it has been moved, or when time runs out.
    /// Nothing is taken from Downloads at any other time.
    func getFullIssue() {
        // Through the library proxy when one is set, so the download includes subscriber-only papers.
        Platform.open(settings.proxied(cellIssuePage))
        startFullIssueWatch()
    }

    func startFullIssueWatch() {
        fullIssueWatchTask?.cancel()
        let started = Date.now
        fullIssueWatchUntil = started.addingTimeInterval(Self.fullIssueWatchDuration)
        fullIssueWatchTask = Task { [weak self] in
            var lastSeen: [URL: String] = [:]   // folder → contents signature, to wait until unpacking finishes
            while let self, !Task.isCancelled, let until = self.fullIssueWatchUntil, Date.now < until {
                for item in self.newFullIssueDownloads(since: started) {
                    let signature = Self.signature(of: item)
                    if lastSeen[item] == signature, self.moveFullIssue(item) {
                        self.stopFullIssueWatch()
                        return
                    }
                    lastSeen[item] = signature
                }
                try? await Task.sleep(for: .seconds(2))
            }
            self?.stopFullIssueWatch()
        }
    }

    func stopFullIssueWatch() {
        fullIssueWatchTask?.cancel()
        fullIssueWatchTask = nil
        fullIssueWatchUntil = nil
    }

    /// "Cell Press_…" folders or ZIPs in Downloads created after `since`.
    private func newFullIssueDownloads(since: Date) -> [URL] {
        let fm = FileManager.default
        // Inside the sandbox, Downloads is a symlink; list the real folder.
        let downloads = fm.urls(for: .downloadsDirectory, in: .userDomainMask)[0].resolvingSymlinksInPath()
        let keys: [URLResourceKey] = [.isDirectoryKey, .creationDateKey]
        guard let items = try? fm.contentsOfDirectory(at: downloads, includingPropertiesForKeys: keys) else {
            log.error("Can't list Downloads")
            return []
        }
        return items.filter { item in
            guard item.lastPathComponent.hasPrefix(Self.bundlePrefix),
                  let created = try? item.resourceValues(forKeys: [.creationDateKey]).creationDate else { return false }
            let isDirectory = (try? item.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) ?? false
            // Browsers use .download/.crdownload until a file is complete, so a .zip is finished.
            return created > since.addingTimeInterval(-5) && (isDirectory || item.pathExtension.lowercased() == "zip")
        }
    }

    /// Names and sizes of a folder's PDFs (or a ZIP's size); unchanged between two checks = finished.
    private static func signature(of item: URL) -> String {
        let fm = FileManager.default
        if item.pathExtension.lowercased() == "zip" {
            return "\((try? item.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? -1)"
        }
        let names = ((try? fm.contentsOfDirectory(atPath: item.path)) ?? []).filter { $0.lowercased().hasSuffix(".pdf") }.sorted()
        guard !names.isEmpty else { return "" }   // still unpacking
        return names.map { name -> String in
            let size = (try? item.appendingPathComponent(name).resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? -1
            return "\(name):\(size)"
        }.joined(separator: "|")
    }

    /// Moves one finished download into the Full issues folder. A newer download of the same
    /// issue replaces the older copy.
    private func moveFullIssue(_ item: URL) -> Bool {
        let fm = FileManager.default
        guard !Self.signature(of: item).isEmpty else { return false }
        let stamp = Self.stampFormatter.string(from: .now)
        let dest = fullIssuesFolder.appendingPathComponent("\(stamp) \(item.deletingPathExtension().lastPathComponent)", isDirectory: true)
        try? fm.removeItem(at: dest)
        let ok: Bool
        if item.pathExtension.lowercased() == "zip" {
            ok = Self.unzip(item, to: dest)
            if ok { try? fm.removeItem(at: item) }
        } else {
            do { try fm.moveItem(at: item, to: dest); ok = true }
            catch { log.error("Couldn't move \(item.lastPathComponent, privacy: .public): \(error.localizedDescription, privacy: .public)"); ok = false }
        }
        if ok {
            log.info("Imported \(item.lastPathComponent, privacy: .public)")
            refreshFullIssueIndex()
        }
        return ok
    }

    /// Rebuilds the paper → PDF map and the list of saved bundles.
    func refreshFullIssueIndex() {
        let fm = FileManager.default
        let cellPapers = issues[.cell]?.papers ?? []
        let titleKeys = cellPapers.map { ($0.id, Self.compactTitle($0.title)) }
        var files: [String: URL] = [:]
        var bundles: [FullIssueBundle] = []

        for dir in (try? fm.contentsOfDirectory(at: fullIssuesFolder, includingPropertiesForKeys: nil)) ?? [] {
            guard let importedOn = Self.stampFormatter.date(from: String(dir.lastPathComponent.prefix(10))) else { continue }
            var count = 0
            var bytes: Int64 = 0
            let walker = fm.enumerator(at: dir, includingPropertiesForKeys: [.fileSizeKey])
            while let file = walker?.nextObject() as? URL {
                guard file.pathExtension.lowercased() == "pdf" else { continue }
                count += 1
                bytes += Int64((try? file.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0)
                // File names are the title's first 50 characters with punctuation turned into "-".
                let stem = Self.compactTitle(file.deletingPathExtension().lastPathComponent)
                guard stem.count >= 15 else { continue }
                let hits = titleKeys.filter { $0.1.hasPrefix(stem) }
                if hits.count == 1 { files[hits[0].0] = file }
            }
            bundles.append(FullIssueBundle(url: dir, importedOn: importedOn, pdfCount: count, bytes: bytes))
        }
        fullIssueFiles = files
        fullIssueBundles = bundles.sorted { $0.importedOn > $1.importedOn }
    }

    /// Deletes bundles older than 30 days (called at launch and on refresh).
    func cleanUpFullIssues() {
        refreshFullIssueIndex()
        let expired = fullIssueBundles.filter { $0.deletesOn < .now }
        guard !expired.isEmpty else { return }
        expired.forEach { try? FileManager.default.removeItem(at: $0.url) }
        refreshFullIssueIndex()
    }

    func deleteAllFullIssues() {
        fullIssueBundles.forEach { try? FileManager.default.removeItem(at: $0.url) }
        refreshFullIssueIndex()
    }

    // MARK: Helpers

    private static let stampFormatter: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        return f
    }()

    /// Lowercase ASCII letters and digits only, so "SWI/SNF-associated" and "SWI-SNF-associated" agree.
    static func compactTitle(_ s: String) -> String {
        s.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: Locale(identifier: "en_US_POSIX"))
            .lowercased()
            .filter { $0.isASCII && ($0.isLetter || $0.isNumber) }
    }

    private static func unzip(_ zip: URL, to dest: URL) -> Bool {
        #if os(iOS)
        return false   // Cell full issues are taken from Downloads on the Mac only
        #else
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/usr/bin/ditto")
        p.arguments = ["-x", "-k", zip.path, dest.path]
        do {
            try p.run()
            p.waitUntilExit()
            return p.terminationStatus == 0
        } catch {
            return false
        }
        #endif
    }
}
