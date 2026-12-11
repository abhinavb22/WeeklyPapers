import Foundation

/// How label folders are filled in an "export everything" ZIP.
enum ExportStyle {
    case copies     // real PDFs in every label folder (bigger, works anywhere)
    case symlinks   // relative symlinks into Papers/ (small; works on Mac/Linux after unzipping)
}

enum ExportError: LocalizedError {
    case nothingToExport, zipFailed
    var errorDescription: String? {
        switch self {
        case .nothingToExport: "None of these papers has a saved PDF, so there is nothing to put in the ZIP. Save the papers first (Save file in the reader), then export."
        case .zipFailed: "Couldn't create the ZIP file."
        }
    }
}

/// Exporting saved papers as ZIP files. Built in a temporary folder, zipped with ditto (which keeps
/// relative symlinks), then copied to where the user chose.
extension Library {

    /// PDFs in Papers/ that carry the label itself.
    func savedFiles(withLabel label: String) -> [URL] {
        papers(withLabel: label).compactMap { savedFile(for: $0) }
    }

    /// PDFs in Papers/ with the label or a label inside it.
    func savedFiles(inLabel label: String) -> [URL] {
        papers(inLabel: label).compactMap { savedFile(for: $0) }
    }

    /// One label: a folder named after it with real copies of its saved PDFs.
    /// Returns how many labelled papers were left out because they have no saved PDF.
    @discardableResult
    func exportLabel(_ label: String, to dest: URL) async throws -> Int {
        // A group takes in the papers of every label inside it.
        try await exportPapers(papers(inLabel: label), name: Self.labelParts(label).joined(separator: " - "), to: dest)
    }

    /// Any list of papers (e.g. the filtered Collections list): a folder with real copies of their
    /// saved PDFs. Returns how many were left out because they have no saved PDF.
    @discardableResult
    func exportPapers(_ list: [Paper], name: String, to dest: URL) async throws -> Int {
        let files = list.compactMap { savedFile(for: $0) }
        guard !files.isEmpty else { throw ExportError.nothingToExport }
        try await buildZip(rootName: name, to: dest) { root in
            for file in files {
                let target = root.appendingPathComponent(file.lastPathComponent)
                if !FileManager.default.fileExists(atPath: target.path) { try FileManager.default.copyItem(at: file, to: target) }
            }
        }
        return list.count - files.count
    }

    /// Everything: Papers/ with every PDF (and supplementary folders), and Collections/<Label>/ for each label, holding either real
    /// copies or relative symlinks ("../../Papers/Name.pdf") that still work once unzipped.
    func exportEverything(style: ExportStyle, to dest: URL) async throws {
        let fm = FileManager.default
        let saved = ((try? fm.contentsOfDirectory(at: papersFolder, includingPropertiesForKeys: nil, options: .skipsHiddenFiles)) ?? [])
            .filter { $0.pathExtension.lowercased() == "pdf" }
        guard !saved.isEmpty else { throw ExportError.nothingToExport }
        let labelled = labels.map { ($0, savedFiles(withLabel: $0)) }.filter { !$0.1.isEmpty }
        try await buildZip(rootName: dest.deletingPathExtension().lastPathComponent, to: dest) { root in
            let savedDir = root.appendingPathComponent("Papers", isDirectory: true)
            try fm.createDirectory(at: savedDir, withIntermediateDirectories: true)
            for file in saved { try fm.copyItem(at: file, to: savedDir.appendingPathComponent(file.lastPathComponent)) }
            // Supplementary folders go along, inside Papers/ as in the app's folder.
            for name in supplements.keys {
                let src = papersFolder.appendingPathComponent(name, isDirectory: true)
                try? fm.copyItem(at: src, to: savedDir.appendingPathComponent(name, isDirectory: true))
            }
            for (label, files) in labelled {
                // Groups are nested folders, as in the app's Collections/.
                let parts = Self.labelParts(label)
                let dir = parts.reduce(root.appendingPathComponent("Collections", isDirectory: true)) { $0.appendingPathComponent($1, isDirectory: true) }
                let up = String(repeating: "../", count: parts.count + 1)
                try fm.createDirectory(at: dir, withIntermediateDirectories: true)
                for file in files {
                    let target = dir.appendingPathComponent(file.lastPathComponent)
                    switch style {
                    case .copies: try fm.copyItem(at: file, to: target)
                    case .symlinks: try fm.createSymbolicLink(atPath: target.path, withDestinationPath: up + "Papers/" + file.lastPathComponent)
                    }
                }
            }
        }
    }

    private func buildZip(rootName: String, to dest: URL, fill: (URL) throws -> Void) async throws {
        let fm = FileManager.default
        let work = fm.temporaryDirectory.appendingPathComponent("export-" + UUID().uuidString, isDirectory: true)
        defer { try? fm.removeItem(at: work) }
        let root = work.appendingPathComponent(Self.cleanLabel(rootName) ?? "Weekly Papers", isDirectory: true)
        try fm.createDirectory(at: root, withIntermediateDirectories: true)
        try fill(root)

        let zip = work.appendingPathComponent("export.zip")
        #if os(macOS)
        let ok = await Task.detached {
            let p = Process()
            p.executableURL = URL(fileURLWithPath: "/usr/bin/ditto")
            // --norsrc/--noextattr: no __MACOSX folder in the ZIP. Symlinks are still kept.
            p.arguments = ["-c", "-k", "--norsrc", "--noextattr", "--keepParent", root.path, zip.path]
            do { try p.run(); p.waitUntilExit(); return p.terminationStatus == 0 } catch { return false }
        }.value
        #else
        // No ditto on iPad: a coordinated read "for uploading" hands back the folder as a ZIP.
        var ok = false
        var coordError: NSError?
        NSFileCoordinator().coordinate(readingItemAt: root, options: .forUploading, error: &coordError) { zipped in
            ok = (try? fm.copyItem(at: zipped, to: zip)) != nil
        }
        #endif
        guard ok else { throw ExportError.zipFailed }
        if fm.fileExists(atPath: dest.path) { try fm.removeItem(at: dest) }   // the save panel already asked
        try fm.copyItem(at: zip, to: dest)
    }
}
