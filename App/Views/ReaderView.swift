import SwiftUI
import PDFKit
import UniformTypeIdentifiers

/// Shows one paper or news piece as a PDF. When the PDF needs a login (paywalled papers, and
/// news PDFs, which need a Nature account or institutional access), a sign-in page is shown and
/// the PDF opens as soon as it arrives. Sites that don't work in the built-in browser (Cell, or any
/// page that fails to load) open in the user's regular browser instead, and the PDF is picked up from
/// the Downloads folder, dropped on the window, or chosen with "Use downloaded PDF…".
struct ReaderView: View {
    @Environment(Library.self) private var library
    @Environment(\.openWindow) private var openWindow
    @Environment(\.openPaper) private var openPaper
    let paperID: String
    /// Set when this window shows one of the paper's supplementary PDFs instead of the paper. All the
    /// reading and markup tools are the same; the notes are the paper's own notes.
    var supplementPath: String? = nil
    private var supplementURL: URL? { supplementPath.map { URL(fileURLWithPath: $0) } }
    /// Where the last page read is remembered.
    private var pageKey: String { supplementPath.map { "supp:" + $0 } ?? paperID }

    private enum Mode: Equatable {
        case loading
        case pdf(URL)
        case signIn         // web view with the sign-in; the PDF is captured when it arrives
        case external(String)   // opened in the regular browser; waiting for the downloaded PDF
        case error(String)
    }

    @State private var mode: Mode = .loading
    @State private var web = WebViewStore()
    @State private var busy = false
    @State private var actionError: String?
    @State private var openedExternallyAt: Date?
    @State private var suggestedFile: URL?
    @State private var dropTargeted = false
    @State private var watchTimedOut = false
    @State private var showNewLabel = false
    @State private var markup = PDFMarkup()
    @State private var find = PDFFind()
    @State private var showFind = false
    /// Bumped by ⌘F so the field gets focus again when the bar is already open.
    @State private var findFocus = 0
    /// Marks pane beside the PDF: comments in the margin, or a list of every mark (remembered).
    @AppStorage("showCommentsPane") private var showComments = true
    /// Markdown notes on the right half (Notes/<paper>.md), remembered.
    @AppStorage("showPaperNotes") private var showPaperNotes = false
    @AppStorage(PDFViewMode.key) private var viewMode = PDFViewMode.page
    #if os(iOS)
    @Environment(\.dismiss) private var dismiss
    @Environment(\.horizontalSizeClass) private var sizeClass
    /// Pencil mode: write on the pages with the Apple Pencil.
    @State private var drawing = false
    #endif

    private var paper: Paper? { library.paper(id: paperID) }
    @State private var docking = NotesDocking.shared
    /// Extra panes showing the same PDF (up to three panes in all, notes included).
    @State private var pdfCopies: [UUID] = []
    #if os(macOS)
    /// Copies moved to windows of their own.
    @State private var popOuts = PDFPopOuts()
    #endif
    /// Moves each pane to the next place in the layout.
    @State private var paneRotation = 0
    private var notesInPanes: Bool { showPaperNotes && paper != nil && !notesDetached }
    private var paneCount: Int { 1 + pdfCopies.count + (notesInPanes ? 1 : 0) }
    /// A supplementary window always shows the notes in its own pane (detaching belongs to the paper's reader).
    private var notesDetached: Bool { supplementPath == nil && docking.detached.contains(paperID) }

    var body: some View {
        VStack(spacing: 0) {
            if mode == .signIn {
                banner(icon: "lock", color: .orange,
                       text: "This PDF needs a sign-in. Sign in below with your institution (or a \(paper?.journal.name ?? "journal") account) — the PDF opens here once you have access. On some sites you may need to click the PDF button after signing in.")
            }
            if let actionError {
                banner(icon: "exclamationmark.triangle", color: .red, text: actionError)
            }
            if let hint = markup.hint {
                banner(icon: "text.cursor", color: .blue, text: hint)
            }
            if let error = markup.saveError {
                banner(icon: "exclamationmark.triangle", color: .red, text: error)
            }
            if showFind, canExport {
                PDFFindBar(find: find) { closeFind() }.id(findFocus)
            }
            content
        }
        .newLabelAlert(isPresented: $showNewLabel, paper: paper)
        #if os(iOS)
        // Narrow window: no room beside the PDF, so the marks open as a sheet.
        .sheet(isPresented: Binding(get: { showComments && sizeClass == .compact && canExport },
                                    set: { if !$0 { showComments = false } })) {
            MarksPane(markup: markup).presentationDetents([.medium, .large])
        }
        #endif
        // A comment started in a popped-out copy is asked for in that window instead.
        .modifier(CommentAlert(markup: markup) { markup.commentView == nil || markup.commentView?.window === markup.view?.window })
        .navigationTitle(supplementURL?.lastPathComponent ?? paper?.title ?? "Paper")
        .platformSubtitle(supplementURL != nil ? "Supplementary · \(paper?.title ?? "")"
                            : paper.map { "\($0.displayJournal) · \(library.typeLabel($0))" } ?? "")
        #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
        #endif
        .toolbar {
            #if os(iOS)
            ToolbarItem(placement: .cancellationAction) {
                Button("Done") { markup.saveNow(); dismiss() }
            }
            #endif
            #if os(iOS)
            ToolbarItem(placement: .primaryAction) {
                if canExport {
                    Toggle(isOn: $drawing) { Label("Pencil", systemImage: "pencil.tip.crop.circle") }
                        .help("Draw with Apple Pencil")
                }
            }
            #endif
            // On the Mac these sit with the rest of the toolbar, not at the leading edge, so the
            // groups read as one run of buttons. On iPad they stay in the overflow menu.
            #if os(macOS)
            ToolbarItemGroup(placement: .primaryAction) {
                if canExport { markupControls }
            }
            #else
            ToolbarItemGroup(placement: .secondaryAction) {
                if canExport { markupControls }
            }
            #endif
            ToolbarItem(placement: .primaryAction) {
                if canExport {
                    Button { openFind() } label: { Label("Find", systemImage: "magnifyingglass") }
                        .keyboardShortcut("f", modifiers: .command)
                        .help("Find (⌘F)")
                }
            }
            ToolbarItemGroup(placement: .primaryAction) {
                #if os(macOS)
                if canExport { viewModeControl; zoomControls }
                #endif
                if canExport && Platform.isMac {
                    Button { pdfCopies.append(UUID()) } label: { Label("Add PDF Pane", systemImage: "plus.rectangle.on.rectangle") }
                        .disabled(paneCount >= 3)
                        .help(paneCount >= 3 ? "Max three panes" : "Split pane")
                    if paneCount >= 2 {
                        PaneLayoutMenu(paneCount: paneCount) { paneRotation += 1 }
                    }
                }
                if canExport, paper != nil {
                    Toggle(isOn: Binding(get: { showPaperNotes || notesDetached }, set: { on in
                        if !on, supplementPath == nil { docking.requestDock(paperID) }   // closes a detached notes window too
                        // Three panes at most: opening the notes closes the last PDF copy if needed.
                        if on, !notesDetached { makeRoom(for: 1) }
                        showPaperNotes = on
                    })) {
                        Label("Notes", systemImage: "square.and.pencil")
                    }
                    .keyboardShortcut("n", modifiers: [.command, .shift])
                    .help("Notes (⇧⌘N)")
                }
                if supplementPath != nil {
                    Button { openPaper(paperID) } label: { Label("Main paper", systemImage: "doc.text") }
                        .help("Open main paper")
                }
                if supplementPath == nil, let p = paper, !library.isSaved(p) {
                    let on = library.isCollected(p)
                    Button { if on { library.removeFromCollection(p) } else { library.addToCollection(p) } } label: {
                        Label(on ? "In Collections" : "Add to Collections", systemImage: on ? "bookmark.fill" : "bookmark")
                            .foregroundStyle(on ? Color.orange : Color.primary)
                    }
                    .help(on ? "Remove from Collections" : "Add to Collections")
                }
                if supplementPath == nil { downloadControl }
                if let p = paper { SupplementToolbarButton(paper: p) }
                Button { Platform.open(paper?.articleURL ?? fallbackURL) } label: { Label("Open in browser", systemImage: "safari") }
                    .help("Open on publisher's site")
                #if os(macOS)
                if canExport { marksPaneToggle }
                #endif
                if let p = paper, !library.isSaved(p), !canExport {
                    Button { choosePDF() } label: { Label("Use downloaded PDF…", systemImage: "doc.badge.plus") }
                        .help("Add downloaded PDF")
                }
            }
        }
        .task(id: paperID) { await load() }
        .onChange(of: mode) { if showFind { closeFind() } }   // a different PDF: old matches don't apply
        // Another pane was used: Find follows it, so ⌘G and the match count stay with what you're reading.
        .onChange(of: markup.focusVersion) { if showFind { find.moveTo(markup.activeView) } }
        #if os(macOS)
        // Detached notes dock back to the paper's own reader, so only that one registers.
        .overlay { if supplementPath == nil, docking.hoverTarget == paperID { NotesDropHint() } }
        .background(WindowAccessor { if supplementPath == nil { docking.registerReader($0, paperID: paperID) } })
        #endif
        .onAppear { if supplementPath == nil { docking.markups[paperID] = markup } }
        #if os(macOS)
        // File ▸ Save As acts on the reader in front.
        .focusedSceneValue(\.savePDFAs, canExport && !busy ? saveElsewhere : nil)
        #endif
    }

    /// Closes PDF copies until `extra` more panes fit (three at most).
    private func makeRoom(for extra: Int) {
        while paneCount + extra > 3, !pdfCopies.isEmpty { pdfCopies.removeLast() }
    }

    private func openFind() {
        find.moveTo(markup.activeView)   // the pane in use, and the PDF may have changed since
        if showFind { findFocus += 1 } else { showFind = true }
    }

    private func closeFind() {
        find.clear()
        showFind = false
    }

    /// Colour, Highlight, Underline, Comment and the Notes panel (only while a PDF is shown).
    @ViewBuilder private var markupControls: some View {
        Menu {
            Picker("Colour", selection: $markup.color) {
                ForEach(MarkColor.allCases) { c in
                    Label { Text(c.title) } icon: { Image(platformImage: c.swatch) }.tag(c)
                }
            }
            .pickerStyle(.inline)
        } label: {
            Label { Text("Colour") } icon: { Image(platformImage: markup.color.swatch) }
        }
        .help("Mark colour")
        // Either order works: select text then click, or click (stays on) then select text.
        Toggle(isOn: Binding(get: { markup.activeTool == .highlight }, set: { _ in markup.toolTapped(.highlight) })) {
            Label { Text("Highlight") } icon: { Image(platformImage: MarkIcon.highlight) }
        }
        .keyboardShortcut("h", modifiers: [.command, .control])
        .help("Highlight (⌃⌘H)")
        Toggle(isOn: Binding(get: { markup.activeTool == .underline }, set: { _ in markup.toolTapped(.underline) })) {
            Label { Text("Underline") } icon: { Image(platformImage: MarkIcon.underline) }
        }
        .keyboardShortcut("u", modifiers: [.command, .control])
        .help("Underline (⌃⌘U)")
        Toggle(isOn: Binding(get: { markup.activeTool == .erase }, set: { _ in markup.toolTapped(.erase) })) {
            Label("Erase", systemImage: "eraser")
        }
        .keyboardShortcut("e", modifiers: [.command, .control])
        .help("Erase (⌃⌘E)")
        Button { markup.undo() } label: { Label("Undo", systemImage: "arrow.uturn.backward") }
            .help("Undo (⌘Z)")
        Button { markup.beginComment() } label: { Label("Comment", systemImage: "text.bubble") }
            .keyboardShortcut("m", modifiers: [.command, .control])
            .help("Comment (⌃⌘M)")
        #if !os(macOS)
        marksPaneToggle
        #endif
    }

    /// Opens the pane of comments and highlights. On the Mac it sits at the right-hand end of the
    /// toolbar, the side the pane itself opens on; on iPad it stays with the markup tools.
    private var marksPaneToggle: some View {
        Toggle(isOn: $showComments) {
            Label("Comments & Highlights (\(markup.marks.count))", systemImage: "sidebar.right")
        }
        .help("Comments & highlights")
    }

    /// One button switching whichever PDF pane was last used between whole pages and single
    /// columns. The icon is a page with two columns: both lit in page view, the left one only in
    /// column view. (Refitting the column after a zoom is ⌘0, or the zoom label.)
    private var viewModeControl: some View {
        let column = markup.columnActive
        return Button { setViewMode(column ? .page : .column) } label: {
            Label { Text(column ? "Page view" : "Column view") }
                icon: { Image(platformImage: column ? ViewModeIcon.column : ViewModeIcon.page) }
        }
        .help(column ? "Page view" : "Column view")
    }

    private func setViewMode(_ m: PDFViewMode) {
        viewMode = m   // remembered, and the mode a new pane opens in
        guard let v = markup.activeView else { return }
        if m == .column {
            if v.columnMode { v.fitColumn() } else { v.columnMode = true }
        } else {
            v.columnMode = false
        }
        markup.zoomChanged()
    }

    /// − / zoom % (click to fit) / +. Pinch and ⌘-scroll zoom too.
    private var zoomControls: some View {
        ControlGroup {
            Button { markup.activeView?.zoom(by: 1 / 1.2) } label: { Label("Zoom Out", systemImage: "minus.magnifyingglass") }
                .keyboardShortcut("-", modifiers: .command)
                .help("Zoom out (⌘−)")
            Button { markup.activeView?.fitWidth() } label: {
                Text(markup.fitting ? "Fit" : markup.columnFitted ? "Column" : "\(Int((markup.zoom * 100).rounded()))%")
                    .monospacedDigit()
                    .frame(width: 50)   // fits the longest of these ("Column"), so nothing shifts
            }
            .keyboardShortcut("0", modifiers: .command)
            .help(markup.columnActive ? "Fit column (⌘0)" : "Fit page (⌘0)")
            Button { markup.activeView?.zoom(by: 1.2) } label: { Label("Zoom In", systemImage: "plus.magnifyingglass") }
                .keyboardShortcut("=", modifiers: .command)
                .help("Zoom in (⌘+)")
        }
    }

    private var fallbackURL: URL { URL(string: "https://www.nature.com/articles/\(paperID)")! }

    @ViewBuilder private var content: some View {
        switch mode {
        case .loading:
            ProgressView("Loading…").frame(maxWidth: .infinity, maxHeight: .infinity)
        case .pdf(let url):
            // The PDF stays the same view when notes open or close (keeps its scroll position).
            PaneArea(panes: panes(url))
        case .signIn:
            WebViewContainer(store: web)
        case .external(let reason):
            externalPanel(reason)
        case .error(let message):
            ContentUnavailableView {
                Label("Couldn't open this paper", systemImage: "doc.questionmark")
            } description: {
                Text(message)
            } actions: {
                Button("Open on the publisher's site") { Platform.open(paper?.articleURL ?? fallbackURL) }
            }
        }
    }

    /// The PDF, any copies and the notes, rotated by "Rotate Panes".
    private func panes(_ url: URL) -> [PaneItem] {
        var items = [PaneItem(id: "pdf", view: AnyView(pdfWithComments(url)))]
        #if os(macOS)
        for (i, id) in pdfCopies.enumerated() {
            items.append(PaneItem(id: id.uuidString, view: AnyView(
                PDFCopyPane(markup: markup, number: i + 1, onPopOut: { state, size in
                    popOuts.open(markup: markup, state: state,
                                 title: supplementURL?.lastPathComponent ?? paper?.title ?? "Paper", size: size)
                    pdfCopies.removeAll { $0 == id }
                }, onClose: { pdfCopies.removeAll { $0 == id } }))))
        }
        #endif
        if notesInPanes, let paper {
            items.append(PaneItem(id: "notes", view: AnyView(ReaderNotesPane(paper: paper, markup: markup)
                .environment(\.notesCanDetach, supplementPath == nil))))
        }
        let shift = paneRotation % items.count
        return Array(items[shift...] + items[..<shift])
    }

    private func pdfWithComments(_ url: URL) -> some View {
        #if os(macOS)
        HSplitView {
            PDFKitView(url: url, paperID: pageKey, markup: markup)
                .frame(minWidth: 320)
            if showComments {
                MarksPane(markup: markup)
                    .frame(minWidth: 200, idealWidth: 270, maxWidth: 460)
            }
        }
        #else
        HStack(spacing: 0) {
            PDFKitView(url: url, paperID: pageKey, markup: markup, drawing: drawing)
            // Comments and highlights beside the PDF when there's room (a sheet otherwise).
            if showComments, sizeClass == .regular {
                Divider()
                MarksPane(markup: markup).frame(width: 260)
            }
        }
        #endif
    }

    // MARK: Regular-browser flow

    private func externalPanel(_ reason: String) -> some View {
        VStack(spacing: 16) {
            Image(systemName: dropTargeted ? "arrow.down.doc.fill" : "safari")
                .font(.system(size: 44))
                .foregroundStyle(dropTargeted ? Color.accentColor : .secondary)
            Text(openedExternallyAt == nil ? "Open this PDF in your browser" : "Opened in your browser")
                .font(.title2.weight(.semibold))
            Text(reason)
                .multilineTextAlignment(.center)
                .foregroundStyle(.secondary)
                .frame(maxWidth: 460)
            Text(Platform.isMac
                 ? "Download the PDF there (sign in if asked). Weekly Papers watches your Downloads folder and opens it here — or drop the PDF on this window."
                 : "Download the PDF in Safari (sign in if asked), then tap Use downloaded PDF… and pick it from Downloads in Files.")
                .font(.callout)
                .multilineTextAlignment(.center)
                .frame(maxWidth: 460)
            if !Platform.isMac {
                EmptyView()
            } else if watchTimedOut {
                Text("Stopped watching Downloads after 5 minutes. Click Open again to restart, or add the PDF yourself.")
                    .font(.caption).foregroundStyle(.secondary)
            } else if let since = openedExternallyAt {
                HStack(spacing: 6) {
                    ProgressView().controlSize(.small)
                    Text("Waiting for the PDF in Downloads (until \(since.addingTimeInterval(Library.fullIssueWatchDuration).formatted(date: .omitted, time: .shortened)))…")
                        .font(.caption).foregroundStyle(.secondary)
                }
            }
            if let suggestedFile {
                Button("Use “\(suggestedFile.lastPathComponent)”") { importFile(suggestedFile) }
                    .buttonStyle(.borderedProminent)
            }
            HStack {
                Button(openedExternallyAt == nil ? "Open in browser" : "Open again") { openExternally() }
                Button("Use downloaded PDF…") { choosePDF() }
            }
            if paper?.journal == .cell && Platform.isMac {
                VStack(spacing: 6) {
                    Divider().frame(maxWidth: 300)
                    Text("Reading several Cell papers? Download the whole issue once (Cell's “Download full issue”) and every paper in it opens here directly for the next 30 days.")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                        .frame(maxWidth: 420)
                    Button("Get the full issue in your browser") { library.getFullIssue() }
                }
                .padding(.top, 8)
            }
        }
        .padding(32)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(dropTargeted ? Color.accentColor.opacity(0.08) : .clear)
        .dropDestination(for: URL.self) { urls, _ in
            guard let pdf = urls.first(where: { $0.pathExtension.lowercased() == "pdf" }) else { return false }
            importFile(pdf)
            return true
        } isTargeted: { dropTargeted = $0 }
        .task(id: openedExternallyAt) { await watchDownloads() }
    }

    private func openExternally() {
        guard let p = paper else { return }
        Platform.open(library.pdfRequestURL(for: p))
        watchTimedOut = false
        openedExternallyAt = .now
    }

    /// For 5 minutes after "Open in browser", looks for the PDF in Downloads every couple of seconds.
    /// A new file named with the paper's id (Cell PDFs carry the PII, e.g. "PIIS0092867426011992.pdf")
    /// is copied in straight away and the watch stops; any other new PDF is offered as a suggestion.
    /// Files in Downloads are never moved by this.
    private func watchDownloads() async {
        #if os(macOS)
        guard let since = openedExternallyAt, let p = paper else { return }
        // Inside the sandbox, Downloads is a symlink; list the real folder.
        let downloads = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask)[0].resolvingSymlinksInPath()
        let keys = p.downloadKeys.map(Self.compact).filter { $0.count >= 6 }   // short keys would match anything
        let until = since.addingTimeInterval(Library.fullIssueWatchDuration)
        while !Task.isCancelled, case .external = mode {
            guard Date.now < until else {
                watchTimedOut = true
                suggestedFile = nil
                return
            }
            // A full issue fetched with "Get full issue" covers this paper too.
            if let fromIssue = library.fullIssueFile(for: p) {
                mode = .pdf(fromIssue)
                return
            }
            let files = (try? FileManager.default.contentsOfDirectory(at: downloads, includingPropertiesForKeys: [.contentModificationDateKey])) ?? []
            let fresh = files
                .filter { $0.pathExtension.lowercased() == "pdf" }
                .compactMap { url -> (URL, Date)? in
                    guard let d = try? url.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate,
                          d > since.addingTimeInterval(-10) else { return nil }
                    return (url, d)
                }
                .sorted { $0.1 > $1.1 }
            if let match = fresh.first(where: { f in let name = Self.compact(f.0.lastPathComponent); return keys.contains { name.contains($0) } }) {
                importFile(match.0)
                return
            }
            suggestedFile = fresh.first?.0
            try? await Task.sleep(for: .seconds(2))
        }
        #endif
    }

    private static func compact(_ s: String) -> String {
        s.uppercased().filter { $0.isLetter || $0.isNumber }
    }

    private func choosePDF() {
        Task {
            if let url = await Platform.pickFiles(types: [.pdf], message: "Choose the PDF of this paper").first {
                let scoped = url.startAccessingSecurityScopedResource()
                defer { if scoped { url.stopAccessingSecurityScopedResource() } }
                importFile(url)
            }
        }
    }

    private func importFile(_ url: URL) {
        guard let p = paper else { return }
        guard PDFDocument(url: url) != nil else {
            actionError = "“\(url.lastPathComponent)” isn't a readable PDF."
            return
        }
        do {
            mode = .pdf(try library.importPDF(url, for: p))
            actionError = nil
            suggestedFile = nil
        } catch {
            actionError = "Couldn't add the PDF: \(error.localizedDescription)"
        }
    }

    private func banner(icon: String, color: Color, text: String) -> some View {
        HStack(spacing: 8) {
            Image(systemName: icon).foregroundStyle(color)
            Text(text).font(.callout)
            Spacer()
        }
        .padding(10)
        .background(color.opacity(0.1))
    }

    // MARK: Save file / Saved

    @ViewBuilder private var downloadControl: some View {
        if let p = paper {
            if library.isSaved(p) {
                Menu {
                    Section("Labels") {
                        LabelMenuItems(paper: p) { showNewLabel = true }
                    }
                    Divider()
                    if Platform.canReveal, let file = library.savedFile(for: p) {
                        Button("Show in Finder") { Platform.reveal([file]) }
                    }
                    Button("Remove from Saved (keep in Collections)") { library.unsave(p) }
                } label: {
                    Label("Saved", systemImage: "checkmark.circle.fill")
                }
                .labelStyle(.titleAndIcon)
                .help("Saved. Labels or remove")
            } else if busy || library.status[p.id] == .downloading {
                ProgressView().controlSize(.small)
            } else {
                Button { Task { await save(p) } } label: { Label("Save file", systemImage: "square.and.arrow.down") }
                    .labelStyle(.titleAndIcon)
                    .help("Save to Papers")
                    .disabled(!canExport)
            }
        }
    }

    private var canExport: Bool {
        switch mode {
        case .pdf: true
        default: false
        }
    }

    // MARK: Actions

    private func load() async {
        actionError = nil
        if let url = supplementURL {
            guard Coordinated.exists(url) else {
                mode = .error("“\(url.lastPathComponent)” was moved or deleted from the paper's supplementary folder.")
                return
            }
            if let p = paper { markup.supplementLabel = library.supplementLabel(for: url, of: p) }
            _ = await Coordinated.ensureDownloaded(url)
            mode = .pdf(url)
            return
        }
        guard let p = paper else {
            mode = .error("This paper isn't in the current issue anymore.")
            return
        }
        // Saved in Papers/, fetched into tmp/, or inside a saved Cell full issue.
        if let existing = library.readableFile(for: p) {
            // A saved PDF may still be in iCloud only (the other device saved it): fetch it first.
            if !(await Coordinated.ensureDownloaded(existing)) {
                mode = .error("The PDF is still downloading from iCloud. Try again in a moment.")
                return
            }
            mode = .pdf(existing)
            return
        }
        if p.journal.opensInDefaultBrowser {
            let notInSavedIssue = p.journal == .cell && !library.fullIssueBundles.isEmpty
            mode = .external(notInSavedIssue
                ? "This paper wasn't in your saved Cell full issue. Cell only puts papers your browser can access into that download — usually the open-access ones unless you're signed in through your institution. It's opened in your browser instead; or sign in on cell.com and get the full issue again."
                : p.journal.browserReason)
            openExternally()
            return
        }
        do {
            mode = .pdf(try await library.fetchForReading(p))
        } catch SourceError.notPDF {
            startSignIn(for: p)
        } catch {
            mode = .error(error.localizedDescription)
        }
    }

    private func startSignIn(for p: Paper) {
        web.pdfDestination = library.tmpFile(for: p)
        web.onPDFDownloaded = { url in
            mode = .pdf(url)
            library.clearSignInFlags()
        }
        web.onLoadFailed = { message in
            guard mode == .signIn else { return }
            mode = .external("This page couldn't load inside Weekly Papers (\(message)). Open it in your regular browser instead.")
        }
        web.load(library.pdfRequestURL(for: p))
        mode = .signIn
    }

    private func save(_ p: Paper) async {
        actionError = nil
        busy = true
        defer { busy = false }
        await markup.flush()   // so highlights made so far go into the saved copy
        if let saved = await library.saveFile(p) {
            mode = .pdf(saved)   // keep annotating the saved copy from now on
        } else if case .failed(let msg) = library.status[p.id] {
            actionError = msg
        }
    }

    private func saveElsewhere() {
        #if os(iOS)
        Task {
            guard case .pdf(let url) = mode else { return }
            await markup.flush()
            await Platform.export(url)
        }
        #else
        guard let p = paper else { return }
        let panel = NSSavePanel()
        panel.allowedContentTypes = [.pdf]
        panel.canCreateDirectories = true
        panel.nameFieldStringValue = supplementURL?.lastPathComponent ?? p.suggestedFileName
        panel.message = supplementURL != nil ? "Save a copy of this supplementary file" : "Save a copy of this paper"
        guard panel.runModal() == .OK, let target = panel.url else { return }

        Task {
            busy = true
            defer { busy = false }
            do {
                guard case .pdf(let url) = mode else { return }
                await markup.flush()
                try Data(contentsOf: url).write(to: target, options: .atomic)
            } catch {
                actionError = "Couldn't save: \(error.localizedDescription)"
            }
        }
        #endif
    }
}


#if os(macOS)
/// The frontmost reader's "save a copy of this PDF" action, for File ▸ Save As.
struct SavePDFAsKey: FocusedValueKey { typealias Value = () -> Void }

extension FocusedValues {
    var savePDFAs: (() -> Void)? {
        get { self[SavePDFAsKey.self] }
        set { self[SavePDFAsKey.self] = newValue }
    }
}

/// File ▸ Save As, in place of the Save the reader has no use for.
struct ReaderCommands: Commands {
    @FocusedValue(\.savePDFAs) private var savePDFAs

    var body: some Commands {
        CommandGroup(replacing: .saveItem) {
            Button("Save As…") { savePDFAs?() }
                .keyboardShortcut("s", modifiers: [.command, .shift])
                .disabled(savePDFAs == nil)
        }
    }
}
#endif
