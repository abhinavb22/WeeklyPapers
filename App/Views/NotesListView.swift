import SwiftUI
#if os(macOS)
import AppKit
#else
import UIKit
#endif

/// One note file in Notes/, with the paper it belongs to (when the app knows it).
struct NoteEntry: Identifiable, Hashable {
    let url: URL
    let modified: Date
    let text: String
    let paper: Paper?
    var id: String { url.path }

    /// The paper's title, else the note's `title:` property, else the file name.
    var title: String {
        if let paper { return paper.title }
        if let t = Self.property("title", in: text) { return t }
        return url.deletingPathExtension().lastPathComponent.replacingOccurrences(of: "_", with: " ")
    }
    var journal: String? { paper?.displayJournal ?? Self.property("journal", in: text) }
    var date: String? { paper?.date ?? Self.property("date", in: text) }

    /// A few lines to show under the title: "My summary" if written, else the start of the note's body.
    var snippet: String? {
        if isLinked, let s = NoteSummaries.parse(text) { return s }
        var lines = text.components(separatedBy: "\n")
        if lines.first?.trimmingCharacters(in: .whitespaces) == "---",
           let end = lines.dropFirst().firstIndex(where: { $0.trimmingCharacters(in: .whitespaces) == "---" }) {
            lines = Array(lines[(end + 1)...])
        }
        let body = lines.map { $0.trimmingCharacters(in: .whitespaces) }
            .filter { !$0.isEmpty && !$0.hasPrefix("#") && !$0.hasPrefix("<!--") && !$0.hasPrefix("![[") }
            .prefix(3).joined(separator: " ")
        return body.isEmpty ? nil : body
    }

    var hasSummary: Bool { isLinked && NoteSummaries.parse(text) != nil }

    /// A paper's note: its paper is in the app, or the note still names one (pdf/doi properties) after
    /// the paper left. Everything else is a standalone note (e.g. one theme across several papers).
    var isLinked: Bool { paper != nil || Self.property("pdf", in: text) != nil || Self.property("doi", in: text) != nil }

    /// A simple `key: value` (or `key: "value"`) line in the YAML properties.
    static func property(_ key: String, in text: String) -> String? {
        let lines = text.components(separatedBy: "\n")
        guard lines.first?.trimmingCharacters(in: .whitespaces) == "---" else { return nil }
        for line in lines.dropFirst() {
            if line.trimmingCharacters(in: .whitespaces) == "---" { break }
            guard line.hasPrefix(key + ":") else { continue }
            var v = line.dropFirst(key.count + 1).trimmingCharacters(in: .whitespaces)
            if v.hasPrefix("\""), v.hasSuffix("\""), v.count >= 2 { v = String(v.dropFirst().dropLast()).replacingOccurrences(of: "\\\"", with: "\"") }
            return v.isEmpty ? nil : v
        }
        return nil
    }
}

extension Library {
    /// The .md files directly in Notes/ (attachments live in a subfolder and aren't listed).
    func noteFiles() -> [URL] {
        ((try? FileManager.default.contentsOfDirectory(at: notesFolder, includingPropertiesForKeys: [.contentModificationDateKey],
                                                       options: .skipsHiddenFiles)) ?? [])
            .filter { $0.pathExtension.lowercased() == "md" }
    }

    /// Creates a standalone note named after its title ("Theme title.md", numbered if taken) and returns it.
    func createStandaloneNote(title: String) throws -> URL {
        let clean = Library.cleanLabel(title).map { String($0.prefix(80)) } ?? "Untitled note"
        try FileManager.default.createDirectory(at: notesFolder, withIntermediateDirectories: true)
        var url = notesFolder.appendingPathComponent(clean).appendingPathExtension("md")
        var n = 2
        while FileManager.default.fileExists(atPath: url.path) {
            url = notesFolder.appendingPathComponent("\(clean) \(n)").appendingPathExtension("md"); n += 1
        }
        let quoted = "\"" + title.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"") + "\""
        let today = Date.now.formatted(.iso8601.year().month().day())
        let text = ["---", "title: \(quoted)", "created: \(today)", "tags:", "  - note", "---", "",
                    "# \(title)", "", ""].joined(separator: "\n")
        try text.write(to: url, atomically: true, encoding: .utf8)
        NoteSummaries.shared.invalidate()
        return url
    }

    /// Renames a standalone note: its `title:` property and first "# " heading (when that was the old
    /// title), and its file (numbered if the name is taken). Readers showing it follow the new file.
    func renameStandaloneNote(_ url: URL, to title: String) throws -> URL {
        let fm = FileManager.default
        var text = try String(contentsOf: url, encoding: .utf8)
        let old = NoteEntry.property("title", in: text) ?? url.deletingPathExtension().lastPathComponent
        let quoted = "\"" + title.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"") + "\""
        var lines = text.components(separatedBy: "\n")
        var inProps = lines.first?.trimmingCharacters(in: .whitespaces) == "---", hasTitle = false
        for i in lines.indices.dropFirst() where inProps {
            if lines[i].trimmingCharacters(in: .whitespaces) == "---" {
                if !hasTitle { lines.insert("title: \(quoted)", at: i) }
                inProps = false
            } else if lines[i].hasPrefix("title:") {
                lines[i] = "title: \(quoted)"; hasTitle = true
            }
        }
        if let h = lines.firstIndex(where: { $0.hasPrefix("# ") }),
           lines[h].dropFirst(2).trimmingCharacters(in: .whitespaces) == old {
            lines[h] = "# \(title)"
        }
        text = lines.joined(separator: "\n")

        let clean = Library.cleanLabel(title).map { String($0.prefix(80)) } ?? "Untitled note"
        var dest = notesFolder.appendingPathComponent(clean).appendingPathExtension("md")
        var n = 2
        while fm.fileExists(atPath: dest.path), dest.standardizedFileURL != url.standardizedFileURL {
            dest = notesFolder.appendingPathComponent("\(clean) \(n)").appendingPathExtension("md"); n += 1
        }
        if dest.standardizedFileURL != url.standardizedFileURL { try fm.moveItem(at: url, to: dest) }
        try text.write(to: dest, atomically: true, encoding: .utf8)

        let targets = NotesTargets.shared
        for (paper, shown) in targets.standalone where shown.standardizedFileURL == url.standardizedFileURL {
            targets.standalone[paper] = dest
        }
        if targets.lastPath == url.path { targets.lastPath = dest.path }
        NoteSummaries.shared.invalidate()
        return dest
    }

    /// "Wang et al. 2026, Cell"
    func shortCitation(_ p: Paper) -> String {
        let surname = p.firstAuthorFamily ?? p.authors.first?.split(separator: " ").last.map(String.init) ?? ""
        let who = surname.isEmpty ? "" : (p.authors.count > 1 ? "\(surname) et al." : surname)
        let year = String(p.date.prefix(4))
        return [who, year].filter { !$0.isEmpty }.joined(separator: " ") + (p.displayJournal.isEmpty ? "" : ", \(p.displayJournal)")
    }

    /// A one-line reference to a paper for a standalone note: "- **Wang et al. 2026, Cell**: Title (DOI link)".
    func paperReference(_ p: Paper) -> String {
        let link = p.doi.isEmpty ? "" : " ([doi](https://doi.org/\(p.doi)))"
        return "- **\(shortCitation(p))**: \(p.title)\(link)"
    }

    /// The standalone notes, newest edit first.
    func standaloneNotes() -> [NoteEntry] { loadNoteEntries().filter { !$0.isLinked } }

    /// Every note, newest edit first, matched to its paper by file name (notes are named like the PDF).
    func loadNoteEntries() -> [NoteEntry] {
        var known: [String: Paper] = [:]
        let candidates = allCollected + Array(laterPapers.values) + papers + allPubmedPapers + allBioRxivPapers + allMedRxivPapers + allArXivPapers + allPeoplePapers
        for p in candidates {
            let base = (p.suggestedFileName as NSString).deletingPathExtension
            if known[base] == nil { known[base] = p }
        }
        return noteFiles().map { url in
            let modified = (try? url.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
            let text = (try? String(contentsOf: url, encoding: .utf8)) ?? ""
            return NoteEntry(url: url, modified: modified, text: text, paper: known[url.deletingPathExtension().lastPathComponent])
        }
        .sorted { $0.modified > $1.modified }
    }
}

/// Sidebar → Notes: every note in the Notes folder on the left; the chosen one opens on the right in the
/// same editor as the reader (Source / Live / Reading, day or night, saves as you type).
struct NotesListView: View {
    @Environment(Library.self) private var library
    @Environment(\.openWindow) private var openWindow
    @Environment(\.openPaper) private var openPaper
    let search: String

    @State private var entries: [NoteEntry] = []
    @AppStorage("notesListSelection") private var selectedPath = ""
    @State private var trashing: NoteEntry?
    @State private var renamingNote: NoteEntry?
    @AppStorage("notesFilter") private var filter = NotesFilter.all
    @State private var showNewNote = false
    @State private var insertRequest: NoteInsertRequest?
    /// Standalone: Collections on the right, to open papers and add them to the note.
    @AppStorage("notesShowCollections") private var showCollections = true
    @State private var createError: String?
    /// The list's share of the width (about a third by default); drag the divider to change it.
    @AppStorage("notesListFraction") private var listFraction = 0.33
    @State private var dragStartFraction: Double?

    private static func listWidth(fraction: Double, total: CGFloat) -> CGFloat {
        min(max(total * fraction, 280), max(total - 380, 280))   // keep both sides usable
    }

    private var shown: [NoteEntry] {
        let kind = entries.filter { filter.includes($0) }
        let q = search.trimmingCharacters(in: .whitespaces)
        guard !q.isEmpty else { return kind }
        return kind.filter { $0.title.localizedCaseInsensitiveContains(q) || $0.text.localizedCaseInsensitiveContains(q) }
    }

    private var selected: NoteEntry? { entries.first { $0.id == selectedPath } }

    var body: some View {
        GeometryReader { geo in
            let listWidth = Self.listWidth(fraction: listFraction, total: geo.size.width)
            HStack(spacing: 0) {
                VStack(spacing: 0) {
                    listHeader
                    Divider()
                    if filter == .standalone && !entries.filter({ !$0.isLinked }).isEmpty {
                        newNoteRow
                        Divider()
                    }
                    list.frame(maxHeight: .infinity)
                        .tourAnchor(shown.isEmpty ? nil : "notes.list")
                    if filter == .standalone && showCollections {
                        // Collections in the bottom half, to open papers and add them to the note.
                        Divider()
                        CollectionsSidePanel(note: selected.flatMap { $0.isLinked ? nil : $0.url }) { paper in
                            guard let note = selected, !note.isLinked else { return }
                            insertRequest = NoteInsertRequest(url: note.url, text: library.paperReference(paper))
                        }
                            .frame(height: geo.size.height / 2)
                    }
                }
                .frame(width: listWidth)
                SplitDivider { x in
                    let base = dragStartFraction ?? listFraction
                    if dragStartFraction == nil { dragStartFraction = listFraction }
                    listFraction = min(max(base + x / max(geo.size.width, 1), 0.2), 0.6)
                } onEnd: { dragStartFraction = nil }
                editor.frame(maxWidth: .infinity, maxHeight: .infinity)
                    .tourAnchor("notes.editor")
            }
        }
        .toolbar { ToolbarItem { TourButton(tour: Tours.notes) } }
        .navigationTitle("Notes")
        .navigationSubtitle(subtitle)
        .sheet(item: $renamingNote) { entry in
            NewNoteSheet(renaming: entry.title) { title in
                renamingNote = nil
                guard let title, title != entry.title else { return }
                // Close its editor first, so any last typing is saved to the old file before it moves.
                let wasOpen = selectedPath == entry.id
                if wasOpen { selectedPath = "" }
                DispatchQueue.main.async {
                    do {
                        let url = try library.renameStandaloneNote(entry.url, to: title)
                        reload()
                        if wasOpen { selectedPath = url.path }
                    } catch {
                        createError = error.localizedDescription
                    }
                }
            }
        }
        .sheet(isPresented: $showNewNote) {
            NewNoteSheet { title in
                showNewNote = false
                guard let title else { return }
                do {
                    let url = try library.createStandaloneNote(title: title)
                    if filter == .linked { filter = .all }
                    reload()
                    selectedPath = url.path
                } catch {
                    createError = error.localizedDescription
                }
            }
        }
        .alert("Couldn't create the note", isPresented: Binding(get: { createError != nil }, set: { if !$0 { createError = nil } })) {
            Button("OK") { createError = nil }
        } message: { Text(createError ?? "") }
        .onAppear { reload() }
        .onChange(of: selectedPath) { _, _ in reload() }   // picks up the last edit's order and summary
        .onReceive(NotificationCenter.default.publisher(for: Platform.didBecomeActive)) { _ in reload() }
        .confirmationDialog("Move this note to the Trash?", isPresented: Binding(get: { trashing != nil }, set: { if !$0 { trashing = nil } }),
                            presenting: trashing) { entry in
            Button("Move to Trash", role: .destructive) {
                try? FileManager.default.trashItem(at: entry.url, resultingItemURL: nil)
                if selectedPath == entry.id { selectedPath = "" }
                NoteSummaries.shared.invalidate()
                reload()
            }
        } message: { entry in
            Text("“\(entry.url.lastPathComponent)” goes to the Trash; you can put it back from there.")
        }
    }

    private var subtitle: String {
        let linked = entries.filter(\.isLinked).count
        let standalone = entries.count - linked
        return "\(entries.count) note\(entries.count == 1 ? "" : "s") · \(linked) linked · \(standalone) standalone"
    }

    private func reload() {
        entries = library.loadNoteEntries()
        if !selectedPath.isEmpty, !entries.contains(where: { $0.id == selectedPath }) { selectedPath = "" }
    }

    // MARK: List

    /// Filter (All / Linked / Standalone) and New Note, at the top of the list.
    private var listHeader: some View {
        HStack(spacing: 8) {
            Picker("Show", selection: $filter) {
                ForEach(NotesFilter.allCases) { Text($0.title).tag($0) }
            }
            .pickerStyle(.segmented)
            .labelsHidden()
            .fixedSize()
            .help("All notes, notes on a paper, or standalone notes (yours, not tied to one paper)")
            Spacer(minLength: 8)
            if filter == .standalone {
                Button { showCollections.toggle() } label: { Image(systemName: "bookmark") }
                    .buttonStyle(.borderless)
                    .foregroundStyle(showCollections ? Color.accentColor : .secondary)
                    .help(showCollections ? "Hide Collections" : "Show Collections, to open papers and add them to the note")
            }
        }
        .padding(.horizontal, 12).padding(.vertical, 8)
        .background(Palette.page)
        .tourAnchor("notes.filter")
    }

    /// Standalone only: make a new note.
    private var newNoteRow: some View {
        Button { showNewNote = true } label: {
            Label("New standalone note", systemImage: "plus.circle.fill")
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
        }
        .buttonStyle(.borderless)
        .padding(.horizontal, 14).padding(.vertical, 8)
        .background(Palette.page)
        .help("A note that isn't tied to one paper, e.g. a theme across several papers")
    }

    @ViewBuilder private var list: some View {
        if entries.isEmpty {
            ContentUnavailableView("No notes yet", systemImage: "note.text",
                                   description: Text("Open a paper and write in its Notes pane. Notes are saved as Markdown files in your folder's Notes/ and show up here."))
        } else if shown.isEmpty && search.trimmingCharacters(in: .whitespaces).isEmpty && filter == .standalone {
            ContentUnavailableView {
                Label("No standalone notes yet", systemImage: "square.and.pencil")
            } description: {
                Text("A standalone note isn't tied to one paper, e.g. a theme you're reading several papers on.")
            } actions: {
                Button("New Note") { showNewNote = true }
            }
        } else if shown.isEmpty && search.trimmingCharacters(in: .whitespaces).isEmpty {
            ContentUnavailableView("No notes on papers", systemImage: "note.text",
                                   description: Text("Open a paper and write in its Notes pane."))
        } else if shown.isEmpty {
            ContentUnavailableView.search(text: search)
        } else {
            List(selection: Binding(get: { selectedPath.isEmpty ? nil : selectedPath }, set: { selectedPath = $0 ?? "" })) {
                ForEach(shown) { entry in
                    NoteRow(entry: entry)
                        .tag(entry.id)
                        .contextMenu { menu(for: entry) }
                }
            }
            .listStyle(.inset)
            .scrollContentBackground(.hidden)
            .background(Palette.page)
        }
    }

    @ViewBuilder private func menu(for entry: NoteEntry) -> some View {
        if let paper = entry.paper {
            Button("Open Paper") { openPaper(paper.id) }
        }
        Button("Show in Finder") { Platform.reveal([entry.url]) }
        if Library.obsidianApp != nil {
            Button("Open in Obsidian") { Self.openInObsidian(entry.url) }
        }
        Divider()
        if !entry.isLinked {
            Button("Rename…") { renamingNote = entry }
        }
        Button("Move to Trash…") { trashing = entry }
    }

    static func openInObsidian(_ url: URL) {
        var c = URLComponents()
        c.scheme = "obsidian"; c.host = "open"
        c.queryItems = [URLQueryItem(name: "path", value: url.path)]
        if let link = c.url { Platform.open(link) }
    }

    // MARK: Editor

    @ViewBuilder private var editor: some View {
        if let entry = selected {
            if let paper = entry.paper {
                NotesPane(paper: paper, markup: nil)
                    .id(entry.id)   // a fresh editor per note, so the previous one saves when you switch
            } else {
                StandaloneNoteEditor(url: entry.url, insertRequest: insertRequest).id(entry.id)
            }
        } else {
            ContentUnavailableView("Choose a note", systemImage: "square.and.pencil",
                                   description: Text("Click a note on the left to read or edit it."))
        }
    }
}

/// A row in the notes list: title, journal and date, a few lines of the note, when it was last edited.
private struct NoteRow: View {
    @Environment(Library.self) private var library
    @Environment(\.openWindow) private var openWindow
    @Environment(\.openPaper) private var openPaper
    @Environment(\.backgroundProminence) private var prominence   // .increased when the row is selected
    @AppStorage(TitleFont.key) private var titleFontChoice = TitleFont.charter.rawValue   // redraws on change
    let entry: NoteEntry

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack(alignment: .top, spacing: 8) {
                Text(entry.title)
                    .font(Palette.titleFont(15))
                    .foregroundStyle(Palette.title)
                    .lineLimit(2)
                Spacer(minLength: 4)
                if let paper = entry.paper { pdfButton(paper) }
            }
            HStack(spacing: 6) {
                if let journal = entry.journal {
                    Text(journal.uppercased()).font(.caption.weight(.bold))
                        .foregroundStyle(entry.paper?.journal.accent ?? .secondary)
                }
                if let date = entry.date { Text(Library.shortDate(date) ?? date).font(.caption).foregroundStyle(.secondary) }
                if entry.paper == nil && entry.isLinked {
                    Text("Paper not in app").font(.caption).foregroundStyle(.orange)
                        .help("The paper this note is about isn't in the app any more. You can still read and edit the note.")
                } else if !entry.isLinked {
                    Label("Standalone", systemImage: "square.and.pencil")
                        .font(.caption.weight(.semibold)).foregroundStyle(.teal)
                        .help("Your own note, not tied to one paper")
                }
                Spacer(minLength: 4)
                Text(entry.modified.formatted(.relative(presentation: .named)))
                    .font(.caption).foregroundStyle(.tertiary)
                    .help("Last edited \(entry.modified.formatted(date: .abbreviated, time: .shortened))")
            }
            if let snippet = entry.snippet {
                Text(snippet)
                    .font(.system(size: 12.5))
                    .foregroundStyle(entry.hasSummary ? Palette.title : Palette.abstract)
                    .lineLimit(3)
                    .lineSpacing(1.5)
            }
        }
        .padding(.vertical, 5)
    }

    /// A muted brick red (softer in dark mode). On a selected (blue) row it becomes a solid capsule.
    static let pdfRed = Palette.adaptive(light: 0xC2453D, dark: 0xE5736A)

    /// Opens the paper in its own window (the reader, with the PDF and this note).
    private func pdfButton(_ paper: Paper) -> some View {
        let selected = prominence == .increased
        return Button { openPaper(paper.id) } label: {
            Label("PDF", systemImage: "book")
                .font(.caption2.weight(.semibold))
                .padding(.horizontal, 6).padding(.vertical, 2)
                .background(Self.pdfRed.opacity(selected ? 1 : 0.14), in: Capsule())
                .foregroundStyle(selected ? Color.white : Self.pdfRed)
        }
        .buttonStyle(.plain)
        .fixedSize()
        .padding(.top, 2)
        .help(library.readableFile(for: paper) == nil
              ? "Open the paper in its own window (no PDF yet: it will be fetched or opened in your browser)"
              : "Open the PDF in its own window. Edits to this note there and here stay in step.")
    }
}

/// The draggable line between the notes list and the editor.
private struct SplitDivider: View {
    let onDrag: (CGFloat) -> Void
    let onEnd: () -> Void

    var body: some View {
        Rectangle()
            .fill(Palette.divider)
            .frame(width: 1)
            .padding(.horizontal, 3)
            .contentShape(Rectangle())
            .columnResizePointer()
            .gesture(DragGesture(coordinateSpace: .global)
                .onChanged { onDrag($0.translation.width) }
                .onEnded { _ in onEnd() })
            .help("Drag to resize")
    }
}

/// Notes page filter.
enum NotesFilter: String, CaseIterable, Identifiable {
    case all, linked, standalone
    var id: String { rawValue }
    var title: String {
        switch self {
        case .all: "All"
        case .linked: "Linked"
        case .standalone: "Standalone"
        }
    }
    func includes(_ e: NoteEntry) -> Bool {
        switch self {
        case .all: true
        case .linked: e.isLinked
        case .standalone: !e.isLinked
        }
    }
}
