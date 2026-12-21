#if os(macOS)
import AppKit
#endif
import SwiftUI
import UniformTypeIdentifiers

/// What a saved file is to its paper: the main text (Papers/<name>.pdf) or one of its supplementary
/// files (Papers/<name>_Supplementary/…).
enum PaperFileRole: String, CaseIterable, Identifiable {
    case main, supplementary
    var id: String { rawValue }
    var title: String { self == .main ? "Main text" : "Supplementary" }
}

struct PaperFile: Identifiable, Hashable {
    let url: URL
    let role: PaperFileRole
    var id: URL { url }
    var isPDF: Bool { url.pathExtension.lowercased() == "pdf" }
}

extension Library {
    /// Every file saved for the paper: the main PDF first, then its supplementary files.
    func savedFiles(for p: Paper) -> [PaperFile] {
        var files: [PaperFile] = []
        if let main = savedFile(for: p) { files.append(PaperFile(url: main, role: .main)) }
        files += supplementFiles(for: p).map { PaperFile(url: $0, role: .supplementary) }
        return files
    }

    /// Gives a file the other role. Main → supplementary moves the PDF into the supplementary folder
    /// (the paper then has no main text). Supplementary → main moves a PDF out as the main text; a main
    /// PDF already there becomes supplementary in its place.
    func assign(_ file: PaperFile, as role: PaperFileRole, of p: Paper) {
        guard role != file.role else { return }
        switch role {
        case .supplementary:
            demoteMain(of: p)
        case .main:
            guard file.isPDF else { return }
            if !hasFolder && !chooseFolder() { return }
            demoteMain(of: p)
            let fm = FileManager.default
            let dest = papersFolder.appendingPathComponent(p.suggestedFileName)
            guard (try? fm.moveItem(at: file.url, to: dest)) != nil else { return }
            removeSupplementFolderIfEmpty(of: p)
            refreshSupplements()
            didSave(p)
        }
    }

    /// Moves a file to the Trash (recoverable). For the main PDF, its label aliases go too.
    func removeFile(_ file: PaperFile, of p: Paper) {
        switch file.role {
        case .main:
            unsave(p)
        case .supplementary:
            try? FileManager.default.trashItem(at: file.url, resultingItemURL: nil)
            removeSupplementFolderIfEmpty(of: p)
            refreshSupplements()
        }
    }

    /// The main PDF, if any, becomes a supplementary file (its label aliases are removed).
    private func demoteMain(of p: Paper) {
        guard let main = savedFile(for: p) else { return }
        let fm = FileManager.default
        let folder = supplementFolder(for: p)
        try? fm.createDirectory(at: folder, withIntermediateDirectories: true)
        let dest = Self.freeName(for: main.lastPathComponent, in: folder)
        guard (try? fm.moveItem(at: main, to: dest)) != nil else { return }
        removeLabelAliases(of: p)
        refreshSupplements()
    }

    private func removeSupplementFolderIfEmpty(of p: Paper) {
        let folder = supplementFolder(for: p)
        let left = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil, options: .skipsHiddenFiles)) ?? []
        if left.isEmpty { try? FileManager.default.removeItem(at: folder) }
    }
}

/// Right-click ▸ Manage Files…: every saved file of a paper, each with its role and a remove button.
struct ManageFilesSheet: View {
    @Environment(Library.self) private var library
    @Environment(\.dismiss) private var dismiss
    let paper: Paper

    private var files: [PaperFile] {
        _ = library.supplements   // redraw when the supplementary folders change
        return library.savedFiles(for: paper)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Manage Files").font(.headline)
            Text(paper.title).font(Palette.titleFont(14)).lineLimit(2).fixedSize(horizontal: false, vertical: true)

            if files.isEmpty {
                Text("No saved files.").foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, minHeight: 60)
            } else {
                ScrollView {
                    VStack(spacing: 0) {
                        ForEach(files) { file in
                            row(file)
                            if file != files.last { Divider() }
                        }
                    }
                }
                .frame(maxHeight: 340)
                .background(.background.secondary, in: RoundedRectangle(cornerRadius: 6))
            }

            HStack {
                Button("Add Files…") { library.chooseSupplements(for: paper) }
                Spacer()
                Button("Done") { dismiss() }.keyboardShortcut(.defaultAction)
            }
        }
        .padding(20)
        .frame(width: 560)
        .onAppear { library.refreshSupplements() }
    }

    private func row(_ file: PaperFile) -> some View {
        HStack(spacing: 10) {
            #if os(macOS)
            Image(nsImage: NSWorkspace.shared.icon(forFile: file.url.path))
                .resizable().frame(width: 24, height: 24)
            #else
            Image(systemName: file.isPDF ? "doc.richtext" : "doc").frame(width: 24, height: 24)
            #endif
            VStack(alignment: .leading, spacing: 2) {
                Text(file.url.lastPathComponent).lineLimit(1).truncationMode(.middle)
                if let size = (try? file.url.resourceValues(forKeys: [.fileSizeKey]))?.fileSize {
                    Text(ByteCountFormatter.string(fromByteCount: Int64(size), countStyle: .file))
                        .font(.caption).foregroundStyle(.secondary)
                }
            }
            Spacer(minLength: 8)
            Picker("Role", selection: Binding(get: { file.role }, set: { library.assign(file, as: $0, of: paper) })) {
                ForEach(PaperFileRole.allCases) { r in
                    Text(r.title).tag(r)
                        .selectionDisabled(r == .main && !file.isPDF)
                }
            }
            .labelsHidden().fixedSize()
            .help(file.isPDF ? "What this file is to the paper" : "Only a PDF can be the main text")
            Button { Platform.reveal([file.url]) } label: { Image(systemName: "magnifyingglass") }
                .buttonStyle(.borderless).help("Show in Finder")
            Button(role: .destructive) { library.removeFile(file, of: paper) } label: { Image(systemName: "trash") }
                .buttonStyle(.borderless).help("Move to Trash")
        }
        .padding(.horizontal, 10).padding(.vertical, 8)
    }
}
