import Foundation

/// Reads and writes that a sync service (iCloud Drive, Dropbox) can't interrupt half-way: with the
/// folder shared between a Mac and an iPad, a note or annotated PDF may be updated from either one.
/// Also asks iCloud to download a file that's only in the cloud before reading it.
enum Coordinated {
    static func write(_ data: Data, to url: URL) throws {
        var coordError: NSError?
        var writeError: Error?
        NSFileCoordinator().coordinate(writingItemAt: url, options: .forReplacing, error: &coordError) { target in
            do { try data.write(to: target, options: .atomic) } catch { writeError = error }
        }
        if let e = writeError ?? coordError { throw e }
    }

    static func read(_ url: URL) -> Data? {
        var result: Data?
        var coordError: NSError?
        NSFileCoordinator().coordinate(readingItemAt: url, options: [], error: &coordError) { source in
            result = try? Data(contentsOf: source)
        }
        return result
    }

    /// Whether the file exists, counting one that's only in iCloud for now (on iPad an evicted file
    /// shows up as a hidden ".name.icloud" placeholder; it downloads when opened).
    static func exists(_ url: URL) -> Bool {
        let fm = FileManager.default
        if fm.fileExists(atPath: url.path) { return true }
        #if os(iOS)
        let placeholder = url.deletingLastPathComponent().appendingPathComponent("." + url.lastPathComponent + ".icloud")
        return fm.fileExists(atPath: placeholder.path)
        #else
        return false
        #endif
    }

    /// True when the file is in iCloud but not on this device yet (it starts downloading).
    static func needsDownload(_ url: URL) -> Bool {
        guard let values = try? url.resourceValues(forKeys: [.isUbiquitousItemKey, .ubiquitousItemDownloadingStatusKey]),
              values.isUbiquitousItem == true,
              values.ubiquitousItemDownloadingStatus != .current else { return false }
        try? FileManager.default.startDownloadingUbiquitousItem(at: url)
        return true
    }

    /// Waits (up to `timeout`) until an iCloud file is on this device.
    static func ensureDownloaded(_ url: URL, timeout: TimeInterval = 60) async -> Bool {
        guard needsDownload(url) else { return true }
        let until = Date.now.addingTimeInterval(timeout)
        while Date.now < until {
            try? await Task.sleep(for: .milliseconds(500))
            var u = url
            u.removeAllCachedResourceValues()
            let status = (try? u.resourceValues(forKeys: [.ubiquitousItemDownloadingStatusKey]))?.ubiquitousItemDownloadingStatus
            if status == .current || status == .downloaded { return true }
        }
        return false
    }
}
