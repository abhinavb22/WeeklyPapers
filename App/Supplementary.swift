#if os(macOS)
import AppKit
#else
import UIKit
#endif
import SwiftUI
import UniformTypeIdentifiers

/// Supplementary files: one folder per paper inside Papers/, named like the paper's PDF plus
/// "_Supplementary" (Papers/Wang_2026_Cell_Title_Supplementary/). It can hold anything: one PDF,
/// several PDFs, spreadsheets, videos, zips, subfolders. When it holds exactly one PDF and nothing
/// else, that PDF is the primary supplementary file and opens straight away; otherwise the app asks
/// which file to open. PDFs open in the app's own viewer, everything else in its default app.
extension Library {
    static let supplementSuffix = "_Supplementary"

    func supplementFolderName(for p: Paper) -> String {
        ((collectedVersion(of: p) ?? p).suggestedFileName as NSString).deletingPathExtension + Self.supplementSuffix
    }

    func supplementFolder(for p: Paper) -> URL {
        papersFolder.appendingPathComponent(supplementFolderName(for: p), isDirectory: true)
    }

    /// The paper's supplementary files (top level of its folder, by name), from the cache.
    func supplementFiles(for p: Paper) -> [URL] { supplements[supplementFolderName(for: p)] ?? [] }

    /// The one PDF to open directly, when the folder holds exactly one file and it's a PDF.
    func primarySupplement(for p: Paper) -> URL? {
        let files = supplementFiles(for: p)
        return files.count == 1 && files[0].pathExtension.lowercased() == "pdf" ? files[0] : nil
    }

    /// How quotes from a supplementary PDF are attributed: "Suppl." (or "Suppl. <file>" when the paper
    /// has several supplementary files), so "p. 3" isn't mistaken for the paper's page 3.
    func supplementLabel(for url: URL, of p: Paper) -> String {
        let pdfs = supplementFiles(for: p).filter { $0.pathExtension.lowercased() == "pdf" }
        return pdfs.count > 1 ? "Suppl. \(url.deletingPathExtension().lastPathComponent)" : "Suppl."
    }

    /// Re-reads every *_Supplementary folder in Papers/ (one listing of Papers/, then one per folder).
    func refreshSupplements() {
        let fm = FileManager.default
        var found: [String: [URL]] = [:]
        let dirs = (try? fm.contentsOfDirectory(at: papersFolder, includingPropertiesForKeys: [.isDirectoryKey], options: .skipsHiddenFiles)) ?? []
        for dir in dirs where dir.lastPathComponent.hasSuffix(Self.supplementSuffix)
            && (try? dir.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) == true {
            let items = ((try? fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil, options: .skipsHiddenFiles)) ?? [])
                .sorted { $0.lastPathComponent.localizedStandardCompare($1.lastPathComponent) == .orderedAscending }
            if !items.isEmpty { found[dir.lastPathComponent] = items }
        }
        if found != supplements { supplements = found }
    }

    /// Copies files into the paper's supplementary folder (never overwriting: a name already there gets
    /// " 2", " 3"…). The paper joins Collections. Returns how many were added.
    @discardableResult
    func addSupplements(_ urls: [URL], to p: Paper) -> Int {
        let fm = FileManager.default
        let folder = supplementFolder(for: p)
        try? fm.createDirectory(at: folder, withIntermediateDirectories: true)
        var added = 0
        for url in urls {
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            // Dropping a file that's already in this folder does nothing.
            if url.deletingLastPathComponent().standardizedFileURL == folder.standardizedFileURL { continue }
            let dest = Self.freeName(for: url.lastPathComponent, in: folder)
            if (try? fm.copyItem(at: url, to: dest)) != nil { added += 1 }
        }
        if added > 0, !isCollected(p) { addToCollection(p) }
        refreshSupplements()
        return added
    }

    /// Asks for files (several allowed, any type) and adds them.
    func chooseSupplements(for p: Paper) {
        Task {
            let urls = await Platform.pickFiles(types: [.item], multiple: true, folders: true,
                                                message: "Choose the supplementary files for “\(p.title)”. They're copied into Papers/\(supplementFolderName(for: p))/.",
                                                prompt: "Add")
            if !urls.isEmpty { addSupplements(urls, to: p) }
        }
    }

    /// Moves the paper's supplementary folder to the Trash (recoverable).
    func trashSupplements(of p: Paper) {
        let folder = supplementFolder(for: p)
        guard FileManager.default.fileExists(atPath: folder.path) else { return }
        try? FileManager.default.trashItem(at: folder, resultingItemURL: nil)
        refreshSupplements()
    }

    func showSupplements(of p: Paper) {
        let folder = supplementFolder(for: p)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        Platform.open(folder)
    }

    private static func freeName(for name: String, in folder: URL) -> URL {
        let fm = FileManager.default
        var dest = folder.appendingPathComponent(name)
        let base = (name as NSString).deletingPathExtension, ext = (name as NSString).pathExtension
        var n = 2
        while fm.fileExists(atPath: dest.path) {
            dest = folder.appendingPathComponent(ext.isEmpty ? "\(base) \(n)" : "\(base) \(n).\(ext)")
            n += 1
        }
        return dest
    }
}

// MARK: - Opening

/// A supplementary PDF opened in a reader window: which paper it belongs to, and the file.
struct SupplementTarget: Codable, Hashable {
    let paperID: String
    let path: String
}

enum SupplementOpener {
    /// PDFs open in a reader window (same tools as the paper; its notes are the paper's notes);
    /// folders in Finder; anything else in its default app.
    @MainActor static func open(_ url: URL, paper: Paper, openPaper: OpenPaperAction) {
        let isDir = (try? url.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) ?? false
        if !isDir && url.pathExtension.lowercased() == "pdf" {
            openPaper(ReaderTarget(paperID: paper.id, supplementPath: url.path))
        } else {
            Platform.open(url)
        }
    }
}

// MARK: - The link under the authors

/// "Supplementary PDF" / "Supplementary · 4 files", shown under the author names when the paper has
/// supplementary files. One PDF opens directly; anything else asks which file to open.
struct SupplementLink: View {
    @Environment(Library.self) private var library
    @Environment(\.openWindow) private var openWindow
    @Environment(\.openPaper) private var openPaper
    let paper: Paper
    @State private var hovering = false
    @State private var choosing = false

    var body: some View {
        let files = library.supplementFiles(for: paper)
        if !files.isEmpty {
            let primary = library.primarySupplement(for: paper)
            HStack(spacing: 6) {
            Button {
                if let primary { SupplementOpener.open(primary, paper: paper, openPaper: openPaper) }
                else if files.count == 1 { SupplementOpener.open(files[0], paper: paper, openPaper: openPaper) }
                else { choosing = true }
            } label: {
                HStack(spacing: 4) {
                    Image(systemName: "paperclip").font(.system(size: 9, weight: .semibold))
                    Text(label(files, primary: primary))
                        .font(.system(size: 11, weight: .medium))
                        .underline(hovering)
                }
                .foregroundStyle(Color.accentColor)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .linkPointer()
            .onHover { hovering = $0 }
            .help(primary != nil ? "Open the supplementary PDF (\(primary!.lastPathComponent))"
                  : files.count == 1 ? "Open \(files[0].lastPathComponent)" : "Choose a supplementary file to open")
            .popover(isPresented: $choosing, arrowEdge: .bottom) {
                SupplementChooser(paper: paper) { choosing = false }
            }
            .contextMenu {
                Button("Add Supplementary Files…") { library.chooseSupplements(for: paper) }
                Button("Show in Finder") { library.showSupplements(of: paper) }
            }
            if !library.isSaved(paper) {
                // Supplementary files without the paper itself: say so, so they aren't mistaken for it.
                Text("No main PDF saved")
                    .font(.system(size: 10)).foregroundStyle(.secondary)
                    .help("Only supplementary files are saved for this paper. Drop its PDF on the row to add the main text.")
            }
            }
        }
    }

    private func label(_ files: [URL], primary: URL?) -> String {
        if primary != nil { return "Supplementary PDF" }
        if files.count == 1 { return "Supplementary · \(files[0].lastPathComponent)" }
        return "Supplementary · \(files.count) files"
    }
}

/// The reader's toolbar button: opens the primary supplementary PDF, asks which file when there are
/// several, and with none yet offers to add some.
struct SupplementToolbarButton: View {
    @Environment(Library.self) private var library
    @Environment(\.openWindow) private var openWindow
    @Environment(\.openPaper) private var openPaper
    let paper: Paper
    @State private var choosing = false

    var body: some View {
        let files = library.supplementFiles(for: paper)
        if files.isEmpty {
            Button { library.chooseSupplements(for: paper) } label: {
                Label("Supplementary", systemImage: "paperclip")
            }
            .help("No supplementary files yet. Click to add some (they go in Papers/\(library.supplementFolderName(for: paper))/)")
        } else {
            let primary = library.primarySupplement(for: paper)
            Button {
                if let primary { SupplementOpener.open(primary, paper: paper, openPaper: openPaper) }
                else if files.count == 1 { SupplementOpener.open(files[0], paper: paper, openPaper: openPaper) }
                else { choosing = true }
            } label: {
                Label(files.count == 1 ? "Supplementary" : "Supplementary (\(files.count))", systemImage: "paperclip")
                    .foregroundStyle(Color.accentColor)
            }
            .help(primary != nil ? "Open the supplementary PDF (\(primary!.lastPathComponent))"
                  : files.count == 1 ? "Open \(files[0].lastPathComponent)" : "Supplementary files (\(files.count)): choose one to open")
            .popover(isPresented: $choosing, arrowEdge: .bottom) {
                SupplementChooser(paper: paper) { choosing = false }
            }
            .contextMenu {
                Button("Add Supplementary Files…") { library.chooseSupplements(for: paper) }
                Button("Show in Finder") { library.showSupplements(of: paper) }
            }
        }
    }
}

/// The pop-up asking which supplementary file to open.
struct SupplementChooser: View {
    @Environment(Library.self) private var library
    @Environment(\.openWindow) private var openWindow
    @Environment(\.openPaper) private var openPaper
    let paper: Paper
    let done: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("Which supplementary file?")
                .font(.headline)
                .padding([.horizontal, .top], 12).padding(.bottom, 8)
            Divider()
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(library.supplementFiles(for: paper), id: \.self) { url in
                        SupplementFileRow(url: url) {
                            SupplementOpener.open(url, paper: paper, openPaper: openPaper)
                            done()
                        }
                    }
                }
                .padding(.vertical, 4)
            }
            .frame(maxHeight: 320)
            Divider()
            HStack {
                Button("Add Files…") { done(); library.chooseSupplements(for: paper) }
                Spacer()
                Button("Show in Finder") { done(); library.showSupplements(of: paper) }
            }
            .controlSize(.small)
            .padding(10)
        }
        .frame(width: 380)
    }
}

private struct SupplementFileRow: View {
    let url: URL
    let open: () -> Void
    @State private var hovering = false

    var body: some View {
        Button(action: open) {
            HStack(spacing: 8) {
                Platform.fileIcon(url)
                    .resizable().frame(width: 20, height: 20)
                VStack(alignment: .leading, spacing: 1) {
                    Text(url.lastPathComponent).lineLimit(1).truncationMode(.middle)
                    Text(detail).font(.caption).foregroundStyle(.secondary)
                }
                Spacer()
            }
            .padding(.horizontal, 12).padding(.vertical, 5)
            .background(hovering ? Color.accentColor.opacity(0.12) : .clear)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovering = $0 }
        .help(where_)
    }

    private var isDir: Bool { (try? url.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) ?? false }

    private var detail: String {
        if isDir { return "Folder" }
        let kind = (try? url.resourceValues(forKeys: [.localizedTypeDescriptionKey]).localizedTypeDescription) ?? url.pathExtension.uppercased()
        let size = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize).map { ByteCountFormatter.string(fromByteCount: Int64($0), countStyle: .file) }
        return [kind, size].compactMap { $0 }.joined(separator: " · ")
    }

    private var where_: String {
        if isDir { return "Open the folder in Finder" }
        return url.pathExtension.lowercased() == "pdf" ? "Open in Weekly Papers" : "Open in its default app"
    }
}
