import SwiftUI
#if os(macOS)
import AppKit
#else
import UIKit
#endif
import PDFKit

// Standalone notes: your own notes, not tied to one paper (e.g. a theme across several papers).
// They're edited on the Notes page and, while reading, in the reader's notes pane ("This paper" /
// "Standalone" switch at the top of the pane).

/// Which note each reader's notes pane shows. Shared by the docked pane and a detached notes window.
@Observable @MainActor
final class NotesTargets {
    static let shared = NotesTargets()
    /// Paper id → the standalone note shown while reading that paper (absent = the paper's own note).
    var standalone: [String: URL] = [:]
    /// Papers whose pane is on "Standalone" but no note has been picked yet.
    var choosing: Set<String> = []

    /// The standalone note last used, offered first when switching a pane to Standalone.
    @ObservationIgnored @AppStorage("lastStandaloneNote") var lastPath = ""

    func isStandalone(_ paperID: String) -> Bool { standalone[paperID] != nil || choosing.contains(paperID) }

    func show(_ url: URL, for paperID: String) {
        standalone[paperID] = url
        choosing.remove(paperID)
        lastPath = url.path
    }

    func showPaperNote(_ paperID: String) {
        standalone[paperID] = nil
        choosing.remove(paperID)
    }
}

/// Text to put into the open standalone note at its cursor (the Collections panel's +). Handed to the
/// editor directly; each request has its own id so the same paper can be asked for again.
struct NoteInsertRequest: Equatable {
    let id = UUID()
    let url: URL
    let text: String
}

// MARK: - Reader notes pane with the switch

/// The reader's notes pane: the paper's own note, or a standalone note you're gathering several papers in.
struct ReaderNotesPane: View {
    @Environment(Library.self) private var library
    let paper: Paper
    let markup: PDFMarkup?
    var detached = false
    @State private var targets = NotesTargets.shared
    @State private var showNewNote = false
    @State private var standaloneList: [NoteEntry] = []

    var body: some View {
        VStack(spacing: 0) {
            switchBar
            Divider()
            if let url = targets.standalone[paper.id] {
                StandaloneNoteEditor(url: url, readerPaper: paper, markup: markup, detached: detached).id(url)
            } else if targets.choosing.contains(paper.id) {
                StandaloneChooser(notes: standaloneList, newNote: { showNewNote = true }) { targets.show($0.url, for: paper.id) }
            } else {
                NotesPane(paper: paper, markup: markup, detached: detached)
            }
        }
        .onAppear { standaloneList = library.standaloneNotes() }
        .sheet(isPresented: $showNewNote) {
            NewNoteSheet { title in
                showNewNote = false
                guard let title, let url = try? library.createStandaloneNote(title: title) else { return }
                standaloneList = library.standaloneNotes()
                targets.show(url, for: paper.id)
            }
        }
    }

    private var switchBar: some View {
        HStack(spacing: 8) {
            Picker("Note", selection: Binding(
                get: { targets.isStandalone(paper.id) },
                set: { standalone in
                    if !standalone { targets.showPaperNote(paper.id); return }
                    standaloneList = library.standaloneNotes()
                    if let last = standaloneList.first(where: { $0.url.path == targets.lastPath }) {
                        targets.show(last.url, for: paper.id)
                    } else {
                        targets.choosing.insert(paper.id)
                    }
                })) {
                Text("This paper").tag(false)
                Text("Standalone").tag(true)
            }
            .pickerStyle(.segmented)
            .labelsHidden()
            .fixedSize()
            .help("Write in this paper's own note, or in a standalone note shared across papers")
            if targets.isStandalone(paper.id) {
                Menu {
                    ForEach(standaloneList) { e in
                        Button(e.title) { targets.show(e.url, for: paper.id) }
                    }
                    if !standaloneList.isEmpty { Divider() }
                    Button("New Standalone Note…") { showNewNote = true }
                } label: {
                    Text(currentTitle).lineLimit(1)
                }
                .menuStyle(.borderlessButton)
                .fixedSize()
                .onTapGesture { standaloneList = library.standaloneNotes() }
                .help("Choose the standalone note, or make a new one")
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 12).padding(.vertical, 6)
        .background(Palette.page)
    }

    private var currentTitle: String {
        guard let url = targets.standalone[paper.id] else { return "Choose a note" }
        return standaloneList.first { $0.url == url }?.title ?? url.deletingPathExtension().lastPathComponent
    }
}

/// Pick an existing standalone note or make a new one.
private struct StandaloneChooser: View {
    let notes: [NoteEntry]
    let newNote: () -> Void
    let pick: (NoteEntry) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Which standalone note?").font(.headline)
            Text("Notes you keep across papers, e.g. on a theme. Quotes from this PDF go in with the paper's name and page.")
                .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            Button { newNote() } label: { Label("New Standalone Note…", systemImage: "square.and.pencil") }
            if !notes.isEmpty {
                List(notes) { e in
                    Button { pick(e) } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(e.title).lineLimit(2)
                            Text("Edited \(e.modified.formatted(.relative(presentation: .named)))").font(.caption).foregroundStyle(.secondary)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
                .listStyle(.inset)
            } else {
                Spacer()
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}

// MARK: - Standalone editor

/// The editor for a standalone note (or one whose paper left the app): the same Source / Live / Reading
/// editor, with pictures, tables, PDF export and paper references. In the reader (`readerPaper` set) it
/// also quotes the PDF's selection with the paper's name and page, and can add the paper itself.
struct StandaloneNoteEditor: View {
    @Environment(Library.self) private var library
    @Environment(\.openWindow) private var openWindow
    @Environment(\.openPaper) private var openPaper
    @Environment(\.notesCanDetach) private var canDetach
    let url: URL
    var readerPaper: Paper? = nil
    var markup: PDFMarkup? = nil
    var detached = false
    /// From the Collections panel on the Notes page.
    var insertRequest: NoteInsertRequest? = nil

    @AppStorage(NotesMode.key) private var mode = NotesMode.live
    @AppStorage(NotesTheme.key) private var themeChoice = ""
    private var theme: NotesTheme { NotesTheme(rawValue: themeChoice) ?? .systemDefault }
    @State private var text = ""
    @State private var savedText = ""
    @State private var saveTask: Task<Void, Never>?
    @State private var lastWritten: Date?
    @State private var error: String?
    @State private var hints = HoverHints()
    @State private var bridge = NotesEditorBridge()
    #if os(iOS)
    @State private var handwriting: HandwritingTarget?
    #endif
    @State private var showPaperPicker = false
    @State private var status: String?
    @State private var editorID = UUID()
    @State private var docking = NotesDocking.shared

    var body: some View {
        VStack(spacing: 0) {
            header
            Divider()
            if let error { Text(error).font(.caption).foregroundStyle(.red).padding(8) }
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
        .foregroundStyle(theme.text)
        .background(theme.background)
        .environment(\.colorScheme, theme.scheme)
        #if os(iOS)
        .handwritingSheet($handwriting, notesFolder: library.notesFolder, bridge: bridge) { insertBlock($0) }
        #endif
        .onAppear { load() }
        .onDisappear { saveNow() }
        .onChange(of: text) { _, _ in scheduleSave() }
        .onReceive(NotificationCenter.default.publisher(for: Platform.didBecomeActive)) { _ in
            // Edited elsewhere (e.g. Obsidian) while the app was in the background.
            if text == savedText, let m = modified(), m != lastWritten { load() }
        }
        .onReceive(NotificationCenter.default.publisher(for: NoteSync.didSave)) { adoptSync($0) }
        .onChange(of: insertRequest) { _, request in
            guard let request, request.url.standardizedFileURL == url.standardizedFileURL else { return }
            if text.contains(request.text) { status = "That paper is already in this note."; return }
            spliceAtCursor(request.text)
            status = "Added to the note."
        }
        .onChange(of: docking.pendingDock) { _, id in
            guard detached, let p = readerPaper, id == p.id else { return }
            saveNow()
            docking.completeDock(p.id)
        }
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
                .pickerStyle(.segmented).labelsHidden().fixedSize()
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
            if let p = readerPaper {
                if detached {
                    Button { docking.requestDock(p.id) } label: { Image(systemName: "arrow.down.left.square") }
                        .hoverHint("Put the notes back into the paper's window")
                } else if canDetach && Platform.isMac {
                    Button { saveNow(); docking.detached.insert(p.id); openWindow(id: "notes", value: p.id) } label: { Image(systemName: "arrow.up.right.square") }
                        .hoverHint("Detach the notes into their own window")
                }
            }
            Button { showPaperPicker.toggle() } label: { AddPaperIcon() }
                .hoverHint(readerPaper == nil ? "Add a paper from Collections to this note"
                                         : "Add this paper (or another from Collections) to the note")
                .popover(isPresented: $showPaperPicker, arrowEdge: .bottom) {
                    PaperReferencePicker(current: readerPaper) { paper in
                        showPaperPicker = false
                        insertPaper(paper)
                    }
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
                .menuIndicator(.hidden).fixedSize()
                .hoverHint("Insert a picture or a table")
            #if os(macOS)
            Button { exportPDF() } label: { Image(systemName: "square.and.arrow.up") }
                .hoverHint("Export the note as a PDF")
            #endif
            if readerPaper != nil {
                Button { insertQuote() } label: { Image(systemName: "quote.opening") }
                    .hoverHint("Add the text selected in the PDF as a quote, with the paper's name and page")
                    .disabled(mode == .reading || markup == nil)
            }
            Button { saveNow(); Platform.reveal([url]) } label: { Image(systemName: "folder") }
                .hoverHint("Show the note in Finder")
            if let obsidian = Library.obsidianApp {
                Button { saveNow(); NotesListView.openInObsidian(url) } label: {
                    Platform.fileIcon(obsidian)
                        .resizable().interpolation(.high).frame(width: 17, height: 17)
                }
                .hoverHint("Open this note in Obsidian")
            }
        }
        .buttonStyle(.borderless)
        .padding(.horizontal, 12).padding(.vertical, 8)
        .environment(hints)
        .onHover { inside in if !inside { hints.text = nil } }   // e.g. after a menu opened
    }

    // MARK: Inserting

    /// At the cursor (switching from Reading to Live first), or at the end.
    private func insertBlock(_ block: String) {
        if mode == .reading { mode = .live }
        DispatchQueue.main.async {
            if !bridge.insertBlock(block) {
                if !text.hasSuffix("\n") { text += "\n" }
                text += block + "\n"
            }
        }
    }

    /// Puts `block` on lines of its own at the editor's cursor (or the end), by changing the text itself,
    /// so it works while another view (the Collections list) has the keyboard focus.
    private func spliceAtCursor(_ block: String) {
        if mode == .reading { mode = .live }
        let ns = text as NSString
        var loc = ns.length
        if let cursor = bridge.cursor(matching: text) { loc = min(cursor, ns.length) }
        var insert = block + "\n"
        if loc > 0, ns.character(at: loc - 1) != 10 { insert = "\n" + insert }
        bridge.keepPositionOnce = true
        text = ns.replacingCharacters(in: NSRange(location: loc, length: 0), with: insert)
    }

    private func insertPaper(_ p: Paper) {
        let line = library.paperReference(p)
        if text.contains(line) { status = "That paper is already in this note."; return }
        insertBlock(line)
        status = "Added \(p.title.prefix(60))\(p.title.count > 60 ? "…" : "")."
    }

    /// The PDF's selection as a quote, attributed: "> text" then "> — Wang et al. 2026, Cell, p. 3"
    /// (", Suppl. p. 3" from a supplementary PDF).
    private func insertQuote() {
        guard let p = readerPaper, let sel = markup?.view?.currentSelection,
              let raw = sel.string?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty else {
            error = "Select some text in the PDF first, then click the quote button."
            return
        }
        error = nil
        let quote = raw.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
        var source = library.shortCitation(p)
        if let page = sel.pages.first, let doc = page.document { source += ", " + (markup?.pageLabel(doc.index(for: page)) ?? "p. \(doc.index(for: page) + 1)") }
        insertBlock("> \(quote)\n> — \(source)\n")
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
    private func exportPDF() {
        saveNow()
        let panel = NSSavePanel()
        panel.allowedContentTypes = [.pdf]
        panel.nameFieldStringValue = url.deletingPathExtension().lastPathComponent + ".pdf"
        panel.directoryURL = library.notesFolder
        guard panel.runModal() == .OK, let dest = panel.url else { return }
        let title = NoteEntry.property("title", in: text) ?? url.deletingPathExtension().lastPathComponent
        let data = NotesPDF.render(markdown: text, notesFolder: library.notesFolder, title: title, page: .init(size: NSPrintInfo.shared.paperSize))
        do {
            try data.write(to: dest, options: .atomic)
            error = nil
            status = "Saved “\(dest.lastPathComponent)”."
        } catch {
            self.error = "Couldn't save the PDF: \(error.localizedDescription)"
        }
    }
    #endif

    // MARK: Loading, saving, syncing

    private func modified() -> Date? { try? url.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate }

    private func load() {
        text = (try? String(contentsOf: url, encoding: .utf8)) ?? ""
        savedText = text
        lastWritten = modified()
    }

    private func scheduleSave() {
        guard text != savedText else { return }
        saveTask?.cancel()
        saveTask = Task {
            try? await Task.sleep(for: .milliseconds(700))
            if !Task.isCancelled { saveNow() }
        }
    }

    private func saveNow() {
        saveTask?.cancel()
        guard text != savedText else { return }
        do {
            try Coordinated.write(Data(text.utf8), to: url)
            NoteSync.post(url: url, text: text, sender: editorID)
            savedText = text
            lastWritten = modified()
            error = nil
        } catch {
            self.error = "Couldn't save the note: \(error.localizedDescription)"
        }
    }

    /// The same note was saved in another window: take its text unless there's unsaved typing here.
    private func adoptSync(_ n: Notification) {
        guard let s = NoteSync.Saved(n), s.sender != editorID,
              s.url.standardizedFileURL == url.standardizedFileURL,
              text == savedText, s.text != text else { return }
        savedText = s.text
        lastWritten = modified()
        bridge.keepPositionOnce = true
        text = s.text
    }
}

// MARK: - Sheets and pickers

/// Asks for the title of a new standalone note.
struct NewNoteSheet: View {
    /// Set when renaming: the note's current title.
    var renaming: String? = nil
    let done: (String?) -> Void
    @State private var title = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(renaming == nil ? "New standalone note" : "Rename note").font(.title3.weight(.semibold))
            Text(renaming == nil ? "For notes that aren't about one paper, e.g. a theme you're reading several papers on."
                                 : "Changes the note's title and its file name in Notes/.")
                .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            TextField("Title", text: $title, prompt: Text("e.g. Copper and mitochondrial metabolism"))
                .textFieldStyle(.roundedBorder)
                .onSubmit { submit() }
            HStack {
                Spacer()
                Button("Cancel") { done(nil) }.keyboardShortcut(.cancelAction)
                Button(renaming == nil ? "Create" : "Rename") { submit() }
                    .keyboardShortcut(.defaultAction)
                    .disabled(title.trimmingCharacters(in: .whitespaces).isEmpty)
            }
        }
        .padding(20)
        .frame(width: 440)
        .onAppear { if let renaming { title = renaming } }
    }

    private func submit() {
        let t = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty else { return }
        done(t)
    }
}

/// Search Collections and pick a paper to add to a standalone note (the paper being read comes first).
private struct PaperReferencePicker: View {
    @Environment(Library.self) private var library
    var current: Paper? = nil
    let pick: (Paper) -> Void
    @State private var query = ""

    var body: some View {
        let q = query.trimmingCharacters(in: .whitespaces)
        let papers = library.allCollected.filter { p in
            p.id != current?.id && (q.isEmpty || p.title.localizedCaseInsensitiveContains(q)
                || p.authors.contains { $0.localizedCaseInsensitiveContains(q) } || p.displayJournal.localizedCaseInsensitiveContains(q))
        }
        VStack(alignment: .leading, spacing: 8) {
            if let current {
                Button { pick(current) } label: { Label { Text("Add this paper") } icon: { AddPaperIcon() } }
                Divider()
            }
            TextField("Search Collections", text: $query, prompt: Text("Title, author or journal"))
                .textFieldStyle(.roundedBorder)
            if library.allCollected.isEmpty {
                Text("Collections is empty. Bookmark papers to add them here.").font(.callout).foregroundStyle(.secondary)
            } else {
                List(papers.prefix(200)) { p in
                    Button { pick(p) } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(p.title).lineLimit(2)
                            Text("\(p.displayJournal) · \(Library.shortDate(p.date) ?? p.date)")
                                .font(.caption).foregroundStyle(.secondary)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
                .listStyle(.plain)
            }
        }
        .padding(12)
        .frame(width: 420, height: 380)
    }
}

// MARK: - Collections beside standalone notes

/// Notes page, Standalone: your Collections in the bottom half of the list, to open papers for reading (their notes pane
/// opens on the chosen standalone note) and to add them to the note.
struct CollectionsSidePanel: View {
    @Environment(Library.self) private var library
    @Environment(\.openWindow) private var openWindow
    @Environment(\.openPaper) private var openPaper
    /// The standalone note open on the Notes page, if any.
    let note: URL?
    /// + on a paper: add it to that note.
    let add: (Paper) -> Void
    @State private var query = ""
    /// Labels chosen: a paper shows if it has any of them (none chosen = all papers).
    @State private var chosenLabels: Set<String> = []
    @AppStorage("showPaperNotes") private var showPaperNotes = false

    var body: some View {
        let q = query.trimmingCharacters(in: .whitespaces)
        let labelled = chosenLabels.intersection(library.labels)
        let papers = library.allCollected.filter { p in
            (labelled.isEmpty || !labelled.isDisjoint(with: library.labels(of: p)))
            && (q.isEmpty || p.title.localizedCaseInsensitiveContains(q)
                || p.authors.contains { $0.localizedCaseInsensitiveContains(q) } || p.displayJournal.localizedCaseInsensitiveContains(q))
        }
        VStack(alignment: .leading, spacing: 0) {
            VStack(alignment: .leading, spacing: 6) {
                Label("Collections", systemImage: "bookmark.fill").font(.headline).foregroundStyle(.blue)
                TextField("Search", text: $query, prompt: Text("Title, author or journal"))
                    .textFieldStyle(.roundedBorder)
                if !library.labels.isEmpty { labelChips }
            }
            .padding(10)
            Divider()
            if papers.isEmpty {
                Text(library.allCollected.isEmpty ? "Collections is empty." : chosenLabels.isEmpty ? "No matches." : "No papers with these labels match.")
                    .font(.callout).foregroundStyle(.secondary).padding(12)
                Spacer()
            } else {
                List(papers) { p in row(p) }
                    .listStyle(.inset)
                    .scrollContentBackground(.hidden)
            }
        }
        .background(Palette.page)
    }

    /// Your labels, as in Collections: tap to show only papers with them.
    private var labelChips: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                ForEach(library.labels, id: \.self) { label in
                    Toggle(label, isOn: Binding(
                        get: { chosenLabels.contains(label) },
                        set: { on in if on { chosenLabels.insert(label) } else { chosenLabels.remove(label) } }))
                        .toggleStyle(ChipToggleStyle(color: .green))
                        .controlSize(.small)
                }
                if !chosenLabels.isEmpty {
                    Button("Clear") { chosenLabels.removeAll() }
                        .linkButton().font(.caption)
                }
            }
            .padding(.vertical, 2)
        }
        .help("Show only papers with any of the chosen labels")
    }

    /// Click a paper to open it (with the standalone note beside it); + adds it to the note.
    private func row(_ p: Paper) -> some View {
        HStack(alignment: .top, spacing: 6) {
            CollectionsPanelTitle(paper: p) { open(p) }
            Spacer(minLength: 2)
            Button {
                add(p)
            } label: { Image(systemName: "plus.circle") }
                .buttonStyle(.borderless)
                .disabled(note == nil)
                .help(note == nil ? "Open a standalone note first" : "Add this paper to the note")
        }
        .padding(.vertical, 3)
    }

    private func open(_ p: Paper) {
        if let note {
            NotesTargets.shared.show(note, for: p.id)
            showPaperNotes = true
        }
        openPaper(p.id)
    }
}

/// A paper in the Collections panel: title (underlined on hover) and journal · date; click to open.
private struct CollectionsPanelTitle: View {
    let paper: Paper
    let open: () -> Void
    @State private var hovering = false

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(paper.title)
                .font(Palette.titleFont(13))
                .foregroundStyle(hovering ? Color.accentColor : Palette.title)
                .underline(hovering, color: .accentColor)
                .lineLimit(3)
            HStack(spacing: 4) {
                Text(paper.displayJournal.uppercased()).font(.caption2.weight(.bold)).foregroundStyle(paper.journal.accent)
                Text(Library.shortDate(paper.date) ?? paper.date).font(.caption2).foregroundStyle(.secondary)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
        .linkPointer()
        .onHover { hovering = $0 }
        .onTapGesture(perform: open)
        .help("Open the paper (with the standalone note beside it, if one is open)")
    }
}

/// Colours shared by note rows and the Collections panel.
enum NoteRowColors {
    /// A muted brick red (softer in dark mode).
    static let pdfRed = Palette.adaptive(light: 0xC2453D, dark: 0xE5736A)
}
