import AppKit
import PDFKit
import SwiftUI
import UniformTypeIdentifiers

/// Files dropped on a paper's row. What happens depends on what's dropped and whether the paper's
/// main PDF is already in Papers/:
/// - one PDF, no main PDF yet, and it looks like this paper (title or DOI on its first pages, or no
///   readable text to tell) → it becomes the main PDF straight away;
/// - one file and the main PDF is already saved → it's added as a supplementary file;
/// - anything else (several files, a lone non-PDF, or a lone PDF that doesn't look like this paper)
///   → a sheet lists the files so the user can pick the main text (if wanted) and which to keep.
/// Saving supplementary files without a main PDF is allowed, but the sheet says so first.
struct DroppedFiles: Identifiable {
    let id = UUID()
    let paper: Paper
    let staging: URL          // private copies, so the files stay readable after the drop ends
    let files: [URL]          // in `staging`, in the order dropped
    let suggestedMain: URL?   // the PDF whose first pages match the paper, if any
    let note: String?         // why the sheet opened, when it isn't obvious
}

extension Library {
    static func isPDF(_ url: URL) -> Bool {
        UTType(filenameExtension: url.pathExtension)?.conforms(to: .pdf) == true
    }

    /// Handles a drop on a paper's row. Returns false when there was nothing to do.
    @discardableResult
    func handleDrop(_ urls: [URL], on paper: Paper) -> Bool {
        let p = collectedVersion(of: paper) ?? paper
        let own = Set([savedFile(for: p)?.standardizedFileURL, supplementFolder(for: p).standardizedFileURL].compactMap { $0 })
        let urls = urls.filter { $0.isFileURL && !own.contains($0.standardizedFileURL)
            && !own.contains($0.deletingLastPathComponent().standardizedFileURL) }
        guard !urls.isEmpty else { return false }
        let hasMain = isSaved(p)

        // One file, main PDF already saved: same as before, it's a supplementary file.
        if urls.count == 1, hasMain { return addSupplements(urls, to: p) > 0 }

        // Copy everything first: a dropped file may not stay readable once the drop is over.
        guard let (staging, files) = stage(urls) else { return false }
        let match = files.count > 1 && !hasMain ? files.first { Self.isPDF($0) && looksLikeMain($0, of: p) == true } : nil

        // One PDF, no main PDF yet, and it looks like this paper: it's the main text.
        if files.count == 1, !hasMain, Self.isPDF(files[0]), looksLikeMain(files[0], of: p) != false {
            let ok = saveMainPDF(from: files[0], for: p)
            try? FileManager.default.removeItem(at: staging)
            return ok
        }

        var note: String?
        if files.count == 1, !hasMain {
            note = Self.isPDF(files[0])
                ? "This PDF doesn't seem to be the main text of this paper: its title and DOI aren't on the first pages."
                : "This paper has no main PDF saved yet."
        }
        droppedFiles = DroppedFiles(paper: p, staging: staging, files: files,
                                    suggestedMain: match, note: note)
        return true
    }

    /// true: the PDF's first pages carry the paper's title or DOI. false: it has text but neither.
    /// nil: can't tell (no readable text, e.g. a scan).
    func looksLikeMain(_ url: URL, of p: Paper) -> Bool? {
        guard let reading = PDFIdentifier.read(url, pages: 2), reading.hasText else { return nil }
        if !p.doi.isEmpty, reading.dois.contains(where: { $0.lowercased() == p.doi.lowercased() }) { return true }
        return PDFIdentifier.titleMatches(p.title, in: reading)
    }

    /// Copies the dropped files (folders too) into a private temporary folder.
    private func stage(_ urls: [URL]) -> (URL, [URL])? {
        let fm = FileManager.default
        let staging = fm.temporaryDirectory.appendingPathComponent("Dropped-\(UUID().uuidString)", isDirectory: true)
        guard (try? fm.createDirectory(at: staging, withIntermediateDirectories: true)) != nil else { return nil }
        var files: [URL] = []
        for url in urls {
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            var dest = staging.appendingPathComponent(url.lastPathComponent)
            if fm.fileExists(atPath: dest.path) {   // two dropped files with the same name
                let sub = staging.appendingPathComponent(UUID().uuidString, isDirectory: true)
                try? fm.createDirectory(at: sub, withIntermediateDirectories: true)
                dest = sub.appendingPathComponent(url.lastPathComponent)
            }
            if (try? fm.copyItem(at: url, to: dest)) != nil { files.append(dest) }
        }
        if files.isEmpty { try? fm.removeItem(at: staging); return nil }
        return (staging, files)
    }

    /// Puts a PDF into Papers/ as the paper's main PDF (only when it has none) and collects the paper.
    @discardableResult
    func saveMainPDF(from source: URL, for paper: Paper) -> Bool {
        let p = collectedVersion(of: paper) ?? paper
        guard savedFile(for: p) == nil else { return false }
        guard PDFDocument(url: source) != nil else {
            status[p.id] = .failed("“\(source.lastPathComponent)” isn't a readable PDF")
            return false
        }
        if !hasFolder && !chooseFolder() { return false }
        do {
            let dest = papersFolder.appendingPathComponent(p.suggestedFileName)
            try FileManager.default.createDirectory(at: papersFolder, withIntermediateDirectories: true)
            try FileManager.default.copyItem(at: source, to: dest)
            status[p.id] = nil
            didSave(p)
            return true
        } catch {
            status[p.id] = .failed("Couldn't save: \(error.localizedDescription)")
            return false
        }
    }

    /// The sheet's Save: the chosen main PDF (if any), then the rest as supplementary files.
    func applyDrop(_ d: DroppedFiles, main: URL?, supplements: [URL]) {
        if let main { saveMainPDF(from: main, for: d.paper) }
        if !supplements.isEmpty {
            if !hasFolder && !chooseFolder() { return }
            addSupplements(supplements, to: d.paper)
        }
        finishDrop(d)
    }

    func finishDrop(_ d: DroppedFiles) {
        try? FileManager.default.removeItem(at: d.staging)
        if droppedFiles?.id == d.id { droppedFiles = nil }
    }
}

/// Lists dropped files: pick one PDF as the main text (only while the paper has none) and untick
/// any to leave out. The rest become supplementary files.
struct DroppedFilesSheet: View {
    @Environment(Library.self) private var library
    @Environment(\.dismiss) private var dismiss
    let item: DroppedFiles
    @State private var main: URL?
    @State private var excluded: Set<URL> = []

    private var hasMain: Bool { library.isSaved(item.paper) }
    private var kept: [URL] { item.files.filter { !excluded.contains($0) } }
    private var supplements: [URL] { kept.filter { $0 != main } }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
                Image(systemName: "tray.and.arrow.down").foregroundStyle(.secondary)
                Text(item.files.count == 1 ? "Dropped file" : "Dropped files (\(item.files.count))").font(.headline)
            }
            Text(item.paper.title).font(Palette.titleFont(14)).lineLimit(2).fixedSize(horizontal: false, vertical: true)
            if let note = item.note {
                Text(note).font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }
            if hasMain {
                Label("The main PDF is already saved, so these are added as supplementary files.", systemImage: "checkmark.circle")
                    .font(.caption).foregroundStyle(.secondary)
            }

            ScrollView {
                VStack(spacing: 0) {
                    ForEach(item.files, id: \.self) { file in
                        row(file)
                        if file != item.files.last { Divider() }
                    }
                }
            }
            .frame(maxHeight: 300)
            .background(.background.secondary, in: RoundedRectangle(cornerRadius: 6))

            if !hasMain && main == nil && !kept.isEmpty {
                Label {
                    Text("No main text chosen. This paper has no PDF saved, so these files are kept as supplementary files only. You can add the main PDF later by dropping it on the paper.")
                        .fixedSize(horizontal: false, vertical: true)
                } icon: {
                    Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(.orange)
                }
                .font(.caption)
            }

            HStack {
                Button("Cancel") { close() }.keyboardShortcut(.cancelAction)
                Spacer()
                Button(saveTitle) {
                    library.applyDrop(item, main: main, supplements: supplements)
                    dismiss()
                }
                .keyboardShortcut(.defaultAction)
                .disabled(kept.isEmpty)
            }
        }
        .padding(20)
        .frame(width: 500)
        .onAppear { main = item.suggestedMain }
        .onDisappear { library.finishDrop(item) }
    }

    private var saveTitle: String {
        if main != nil { return supplements.isEmpty ? "Save as Main Text" : "Save" }
        return hasMain ? "Add as Supplementary" : "Save as Supplementary Only"
    }

    private func row(_ file: URL) -> some View {
        let included = !excluded.contains(file)
        let isPDF = Library.isPDF(file)
        return HStack(spacing: 10) {
            Toggle("", isOn: Binding(get: { included }, set: { on in
                if on { excluded.remove(file) } else { excluded.insert(file); if main == file { main = nil } }
            }))
            .labelsHidden().toggleStyle(.checkbox)
            .help(included ? "Leave this file out" : "Keep this file")
            Image(nsImage: NSWorkspace.shared.icon(forFile: file.path)).resizable().frame(width: 22, height: 22)
            VStack(alignment: .leading, spacing: 1) {
                Text(file.lastPathComponent).lineLimit(1).truncationMode(.middle)
                HStack(spacing: 6) {
                    Text(main == file ? "Main text" : included ? "Supplementary" : "Left out")
                        .foregroundStyle(main == file ? Color.accentColor : .secondary)
                    if file == item.suggestedMain {
                        Text("· looks like the main text").foregroundStyle(.secondary)
                    }
                }
                .font(.caption)
            }
            .opacity(included ? 1 : 0.5)
            Spacer()
            if isPDF && !hasMain {
                Button(main == file ? "Main Text" : "Make Main Text") { main = (main == file) ? nil : file; excluded.remove(file) }
                    .controlSize(.small)
                    .buttonStyle(.bordered)
                    .tint(main == file ? .accentColor : nil)
                    .help(main == file ? "Click to keep it as a supplementary file instead" : "Save this PDF as the paper's main PDF")
            }
        }
        .padding(.horizontal, 10).padding(.vertical, 7)
    }

    private func close() {
        library.finishDrop(item)
        dismiss()
    }
}
