import SwiftUI
#if os(macOS)
import AppKit
#else
import UIKit
#endif
import PDFKit

/// The right half of the reader: a Markdown note for this paper, saved as Notes/<paper>.md.
/// Source / Live (styled as you type) / Reading, day or night theme; saves itself as you type; picks up
/// edits made in Obsidian when you come back.
struct NotesPane: View {
    @Environment(Library.self) private var library
    @Environment(\.openWindow) private var openWindow
    @Environment(\.openPaper) private var openPaper
    @Environment(\.notesCanDetach) private var canDetach
    let paper: Paper
    let markup: PDFMarkup?
    /// In its own window (see DetachedNotes.swift) rather than inside the reader.
    var detached = false
    @State private var docking = NotesDocking.shared

    @AppStorage(NotesMode.key) private var mode = NotesMode.live
    @AppStorage(NotesTheme.key) private var themeChoice = ""   // "" = follow the system until switched
    private var theme: NotesTheme { NotesTheme(rawValue: themeChoice) ?? .systemDefault }
    @State private var savedText = ""
    @State private var text = ""
    @State private var exists = false
    @State private var saveTask: Task<Void, Never>?
    @State private var dirty = false
    @State private var lastWritten: Date?
    @State private var error: String?
    @State private var status: String?
    @State private var hints = HoverHints()
    @State private var bridge = NotesEditorBridge()
    #if os(iOS)
    @State private var handwriting: HandwritingTarget?
    #endif
    /// Tells this editor's saves apart from another window's (see NoteSync).
    @State private var editorID = UUID()

    var body: some View {
        VStack(spacing: 0) {
            header
            Divider()
            if let error {
                Text(error).font(.caption).foregroundStyle(.red).padding(8)
            }
            if let status {
                HStack {
                    Image(systemName: "checkmark.circle").foregroundStyle(.green)
                    Text(status).font(.caption)
                    Spacer()
                    Button { self.status = nil } label: { Image(systemName: "xmark") }.buttonStyle(.borderless)
                }
                .padding(.horizontal, 12).padding(.vertical, 6)
            }
            if mode == .reading {
                ScrollView {
                    MarkdownView(text: text, theme: theme, notesFolder: library.notesFolder)
                        .padding(.horizontal, 22).padding(.vertical, 16)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .textSelection(.enabled)
                }
            } else {
                MarkdownEditor(text: $text, theme: theme, live: mode == .live, notesFolder: library.notesFolder, bridge: bridge)
            }
        }
        .onChange(of: text) { _, _ in scheduleSave() }
        .foregroundStyle(theme.text)
        .background(theme.background)
        .environment(\.colorScheme, theme.scheme)
        #if os(iOS)
        .handwritingSheet($handwriting, notesFolder: library.notesFolder, bridge: bridge) { insertBlock($0) }
        #endif
        .task(id: paper.id) { load() }
        .onDisappear { saveNow() }
        .onChange(of: docking.pendingDock) { _, id in
            // Putting a detached note back: save first, so the reader's editor loads the latest text.
            guard detached, id == paper.id else { return }
            saveNow()
            docking.completeDock(paper.id)
        }
        .onReceive(NotificationCenter.default.publisher(for: Platform.didBecomeActive)) { _ in reloadIfChangedOutside() }
        .onReceive(NotificationCenter.default.publisher(for: NoteSync.didSave)) { adoptSync($0) }
    }

    /// The same note was saved in another window (reader, Notes page, detached notes): take its text,
    /// unless this editor has unsaved typing of its own, which it saves (and sends back) shortly.
    private func adoptSync(_ n: Notification) {
        guard let s = NoteSync.Saved(n), s.sender != editorID,
              s.url.standardizedFileURL == library.noteFile(for: paper).standardizedFileURL,
              !dirty, s.text != text else { return }
        savedText = s.text
        exists = true
        lastWritten = modificationDate()
        bridge.keepPositionOnce = true
        text = s.text
    }

    private var header: some View {
        HStack(spacing: 10) {
            // The hovered button's description shows here (in place of the title and modes).
            ZStack(alignment: .leading) {
                HStack(spacing: 10) {
                Label("Notes", systemImage: "square.and.pencil").font(.headline)
                Picker("", selection: $mode) {
                    ForEach(NotesMode.allCases) { m in Text(m.title).help(m.help).tag(m) }
                }
                .pickerStyle(.segmented)
                .labelsHidden()
                .fixedSize()
                .help("Notes view")
                    Spacer(minLength: 0)
                }
                .opacity(hints.text == nil ? 1 : 0)
                if let hint = hints.text {
                    Text(hint)
                        .font(.callout)
                        .foregroundStyle(theme.secondary)
                        .lineLimit(1)
                        .truncationMode(.tail)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            .frame(maxWidth: .infinity)
            Button { themeChoice = theme.toggled.rawValue } label: {
                Image(systemName: theme == .night ? "moon" : "sun.max")
                    .foregroundStyle(theme == .night ? Color(platformColor: theme.nsAccent) : .orange)
            }
            .hoverHint(theme == .night ? "Night theme. Click for day." : "Day theme. Click for night.")
            if detached {
                Button { docking.requestDock(paper.id) } label: { Image(systemName: "arrow.down.left.square") }
                    .hoverHint("Put the notes back into the paper's window (or drag this window onto it)")
            } else if canDetach {
                #if os(macOS)
                Button { detach() } label: { Image(systemName: "arrow.up.right.square") }
                    .hoverHint("Detach the notes into their own window (drag it back onto the paper to put it back)")
                #endif
            }
            Menu {
                Button("Picture…") { insertPicture() }
                #if os(iOS)
                Button("Handwriting") { if mode == .reading { mode = .live }; handwriting = HandwritingTarget() }
                #endif
                Button("Table") { insertBlock("| Column 1 | Column 2 | Column 3 |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |") }
                Divider()
                Text("You can also paste a screenshot or drop a picture into the note.")
            } label: { Image(systemName: "plus.circle") }
                .menuIndicator(.hidden)
                .fixedSize()
                .hoverHint("Insert a picture or a table")
            #if os(macOS)
            Menu {
                Button("Export as PDF…") { exportPDF() }
                Divider()
                Button("Add Notes to Paper") { attachToPaper(remove: false) }
                    .disabled(!canAttach)
                Button("Remove Notes from Paper") { attachToPaper(remove: true) }
                    .disabled(!canAttach)
            } label: { Image(systemName: "square.and.arrow.up") }
                .menuIndicator(.hidden)
                .fixedSize()
                .hoverHint("Export the note as a PDF, or add it as pages at the end of the paper's PDF")
            #endif
            Button { insertQuote() } label: { Image(systemName: "quote.opening") }
                .hoverHint("Add the text selected in the PDF to the note as a quote, with its page number")
                .disabled(mode == .reading || markup == nil)
            Button { revealInFinder() } label: { Image(systemName: "folder") }
                .hoverHint("Show the note in Finder (Notes folder)")
            if let obsidian = Library.obsidianApp {
                Button { saveNow(force: true); library.openNoteInObsidian(paper) } label: {
                    Platform.fileIcon(obsidian)
                        .resizable().interpolation(.high).frame(width: 17, height: 17)
                }
                    .hoverHint("Open this note in Obsidian (when your folder is an Obsidian vault)")
            }
        }
        .buttonStyle(.borderless)
        .padding(.horizontal, 12).padding(.vertical, 8)
        .environment(hints)
        .onHover { inside in if !inside { hints.text = nil } }   // e.g. after a menu opened
    }

    // MARK: Loading and saving

    private func load() {
        saveTask?.cancel()
        if let existing = library.readNote(for: paper) {
            text = existing
            exists = true
        } else {
            text = library.noteTemplate(for: paper)
            exists = false
        }
        savedText = text
        dirty = false
        lastWritten = modificationDate()
    }

    private func scheduleSave() {
        // Only a real edit creates the file (opening a paper doesn't leave empty notes behind).
        guard text != savedText, exists || text != library.noteTemplate(for: paper) else { return }
        dirty = true
        saveTask?.cancel()
        saveTask = Task {
            try? await Task.sleep(for: .milliseconds(700))
            if !Task.isCancelled { saveNow() }
        }
    }

    private func saveNow(force: Bool = false) {
        saveTask?.cancel()
        guard dirty || (force && !exists) else { return }
        do {
            try library.writeNote(text, for: paper)
            NoteSync.post(url: library.noteFile(for: paper), text: text, sender: editorID)
            savedText = text
            exists = true
            dirty = false
            error = nil
            lastWritten = modificationDate()
        } catch {
            self.error = "Couldn't save the note: \(error.localizedDescription)"
        }
    }

    private func modificationDate() -> Date? {
        try? library.noteFile(for: paper).resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate
    }

    /// The note was edited elsewhere (e.g. Obsidian) while the app was in the background.
    private func reloadIfChangedOutside() {
        guard !dirty, let changed = modificationDate(), changed != lastWritten else { return }
        load()
    }

    private func revealInFinder() {
        saveNow(force: true)
        Platform.reveal([library.noteFile(for: paper)])
    }

    // MARK: Pictures, tables, PDF

    /// At the cursor in the editor (switching from Reading to Live first), or at the end.
    private func insertBlock(_ block: String) {
        if mode == .reading { mode = .live }
        DispatchQueue.main.async {
            if !bridge.insertBlock(block) {
                if !text.hasSuffix("\n") { text += "\n" }
                text += block + "\n"
            }
        }
    }

    private func insertPicture() {
        Task {
            let urls = await Platform.pickFiles(types: [.image], multiple: true,
                                                message: "Choose pictures for this note. They're copied into Notes/attachments.")
            guard !urls.isEmpty else { return }
            let names = urls.compactMap { NotesAttachments.copy($0, notesFolder: library.notesFolder) }
            guard !names.isEmpty else { error = "Couldn't copy the picture into the Notes folder."; return }
            insertBlock(names.map { "![[\($0)]]" }.joined(separator: "\n"))
        }
    }

    #if os(macOS)
    private var pageSize: CGSize {
        markup?.view?.document?.page(at: 0)?.bounds(for: .mediaBox).size ?? NSPrintInfo.shared.paperSize
    }

    private func exportPDF() {
        saveNow(force: true)
        let panel = NSSavePanel()
        panel.allowedContentTypes = [.pdf]
        panel.nameFieldStringValue = library.noteFile(for: paper).deletingPathExtension().lastPathComponent + ".pdf"
        panel.directoryURL = library.notesFolder
        guard panel.runModal() == .OK, let url = panel.url else { return }
        let data = NotesPDF.render(markdown: text, notesFolder: library.notesFolder, title: paper.title, page: .init(size: pageSize))
        do {
            try data.write(to: url, options: .atomic)
            error = nil
            status = "Saved “\(url.lastPathComponent)”."
        } catch {
            self.error = "Couldn't save the PDF: \(error.localizedDescription)"
        }
    }

    private var canAttach: Bool { markup?.view?.document != nil || library.readableFile(for: paper) != nil }

    private func attachToPaper(remove: Bool) {
        saveNow(force: !remove)
        Task {
            do {
                let r = try await library.attachNotesPages(to: paper, markdown: remove ? nil : text, markup: markup)
                error = nil
                if remove {
                    status = r.removed == 0 ? "The paper has no notes pages." : "Removed \(r.removed) notes page\(r.removed == 1 ? "" : "s") from the paper."
                } else {
                    let pages = "\(r.added) page\(r.added == 1 ? "" : "s")"
                    status = r.removed == 0 ? "Added \(pages) of notes at the end of the paper."
                                            : "Updated the notes at the end of the paper (\(pages), replacing the \(r.removed) from before)."
                }
            } catch {
                self.error = error.localizedDescription
            }
        }
    }

    private func detach() {
        saveNow()
        docking.detached.insert(paper.id)
        openWindow(id: "notes", value: paper.id)
    }
    #endif

    private func insertQuote() {
        guard let sel = markup?.view?.currentSelection,
              let raw = sel.string?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty else {
            error = "Select some text in the PDF first, then click the quote button."
            return
        }
        error = nil
        let quote = raw.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
        var page = ""
        if let p = sel.pages.first, let doc = p.document {
            page = " (\(markup?.pageLabel(doc.index(for: p)) ?? "p. \(doc.index(for: p) + 1)"))"
        }
        if !text.hasSuffix("\n") { text += "\n" }
        if !text.hasSuffix("\n\n") { text += "\n" }
        text += "> \(quote)\(page)\n\n"
    }
}

// MARK: - Hover hints

extension EnvironmentValues {
    /// False in a supplementary PDF's window: the notes there can't be detached (that belongs to the
    /// paper's own reader window).
    @Entry var notesCanDetach = true
}

/// The description of the note-header button under the pointer (shown in the header, in place of
/// the title and modes, straight away; the usual tooltip also appears after a moment).
@Observable @MainActor
final class HoverHints {
    var text: String?
}

private struct HoverHint: ViewModifier {
    @Environment(HoverHints.self) private var hints: HoverHints?
    let text: String

    func body(content: Content) -> some View {
        content
            .help(text)
            .onHover { inside in
                guard let hints else { return }
                if inside { hints.text = text } else if hints.text == text { hints.text = nil }
            }
    }
}

extension View {
    /// Tooltip plus the instant description in the notes header.
    func hoverHint(_ text: String) -> some View { modifier(HoverHint(text: text)) }
}

// MARK: - Markdown preview

/// A small Markdown renderer for notes: properties, headings, lists, task lists, quotes, code blocks,
/// rules, paragraphs, and inline bold/italic/code/links. [[Wiki links]] show as their name.
struct MarkdownView: View {
    let text: String
    var theme: NotesTheme = .systemDefault
    var notesFolder: URL? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(Array(blocks.enumerated()), id: \.offset) { _, block in
                view(for: block)
            }
        }
    }

    @ViewBuilder private func view(for block: NoteMarkdown.Block) -> some View {
        switch block {
        case .image(let target, let width):
            if let folder = notesFolder, let url = NoteMarkdown.resolveImage(target, notesFolder: folder), let img = NoteMarkdown.loadImage(url) {
                Image(platformImage: img)
                    .resizable()
                    .scaledToFit()
                    .frame(maxWidth: min(width ?? img.size.width, img.size.width), alignment: .leading)
                    .frame(maxWidth: .infinity, alignment: .leading)
            } else {
                Label("Picture not found: \(target)", systemImage: "photo").font(.caption).foregroundStyle(theme.faint)
            }
        case .table(let header, let rows):
            let columns = max(header.count, rows.map(\.count).max() ?? 0)
            ScrollView(.horizontal, showsIndicators: false) {
                Grid(alignment: .leading, horizontalSpacing: 0, verticalSpacing: 0) {
                    ForEach(Array(([header] + rows).enumerated()), id: \.offset) { r, row in
                        GridRow {
                            ForEach(0..<columns, id: \.self) { c in
                                Text(inline(c < row.count ? row[c] : ""))
                                    .font(.system(size: 13, weight: r == 0 ? .semibold : .regular))
                                    .padding(.horizontal, 7).padding(.vertical, 4)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .background(r == 0 ? theme.codeBG : Color.clear)
                                    .border(theme.faint.opacity(0.6), width: 0.5)
                            }
                        }
                    }
                }
                .fixedSize()
            }
        case .properties(let pairs):
            VStack(alignment: .leading, spacing: 3) {
                ForEach(Array(pairs.enumerated()), id: \.offset) { _, kv in
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(kv.0).foregroundStyle(theme.faint).frame(width: 64, alignment: .leading)
                        Text(inline(kv.1)).foregroundStyle(theme.secondary).lineLimit(2)
                    }
                    .font(.system(size: 11.5))
                }
            }
            .padding(10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(theme.codeBG, in: RoundedRectangle(cornerRadius: 8))
        case .heading(let level, let s):
            Text(inline(s))
                .font(level == 1 ? Palette.titleFont(21) : level == 2 ? .system(size: 17, weight: .semibold) : .system(size: 15, weight: .semibold))
                .foregroundStyle(theme.text)
                .padding(.top, level == 1 ? 2 : 6)
        case .bullet(let indent, let s, let task):
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                if let task {
                    Image(systemName: task ? "checkmark.square.fill" : "square").foregroundStyle(task ? theme.accent : theme.secondary)
                } else {
                    Text("•").foregroundStyle(theme.secondary)
                }
                Text(inline(s)).strikethrough(task == true, color: theme.secondary)
            }
            .font(.system(size: 14))
            .padding(.leading, CGFloat(indent) * 18)
        case .numbered(let n, let s):
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(n).foregroundStyle(theme.secondary).monospacedDigit()
                Text(inline(s))
            }
            .font(.system(size: 14))
        case .quote(let s):
            HStack(spacing: 10) {
                RoundedRectangle(cornerRadius: 1.5).fill(theme.accent.opacity(0.7)).frame(width: 3)
                Text(inline(s)).font(.system(size: 14)).italic().foregroundStyle(theme.secondary)
            }
            .fixedSize(horizontal: false, vertical: true)
        case .code(let s):
            Text(s)
                .font(.system(size: 12.5, design: .monospaced))
                .padding(10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(theme.codeBG, in: RoundedRectangle(cornerRadius: 6))
        case .rule:
            Divider().padding(.vertical, 4)
        case .blank(let n):
            // About one line of text per empty line (less the block spacing already there).
            Color.clear.frame(height: CGFloat(n) * 20 - 8)
        case .paragraph(let s):
            Text(inline(s)).font(.system(size: 14)).lineSpacing(3).foregroundStyle(theme.text)
        }
    }

    private func inline(_ s: String) -> AttributedString {
        // [[target|alias]] or [[target]] → the alias / the file name.
        let wiki = s.replacingOccurrences(of: #"\[\[([^\]|]+)\|([^\]]+)\]\]"#, with: "$2", options: .regularExpression)
            .replacingOccurrences(of: #"\[\[(?:[^\]]*/)?([^\]]+?)(?:\.md)?\]\]"#, with: "$1", options: .regularExpression)
        return (try? AttributedString(markdown: wiki, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)))
            ?? AttributedString(wiki)
    }

    private var blocks: [NoteMarkdown.Block] {
        NoteMarkdown.blocks(text).map { block in
            guard case .properties(var pairs) = block else { return block }
            // Long author lists: first few, then "et al."; title and tags aren't worth showing.
            pairs = pairs.map { kv in
                guard kv.0 == "authors" else { return kv }
                let names = kv.1.components(separatedBy: ", ")
                return names.count > 4 ? (kv.0, names.prefix(3).joined(separator: ", ") + " et al.") : kv
            }.filter { $0.0 != "title" && $0.0 != "tags" }
            return .properties(pairs)
        }
    }
}
