import SwiftUI

/// Imports page: search PubMed by title, author, journal and/or PMID, then add papers to
/// Collections. A paper already in Collections (same PMID or DOI) shows "In Collections" instead.
struct ImportsView: View {
    @Environment(Library.self) private var library
    @Environment(\.openWindow) private var openWindow
    // Kept while you move around the sidebar.
    @SceneStorage("import.title") private var title = ""
    @SceneStorage("import.author") private var author = ""
    @SceneStorage("import.journal") private var journal = ""
    @SceneStorage("import.pmid") private var pmid = ""
    @SceneStorage("import.doi") private var doi = ""
    @State private var dropTargeted = false
    /// "Add manually" sheet: empty, or for a PDF that couldn't be identified.
    @State private var manual: ManualRequest?

    struct ManualRequest: Identifiable {
        let id = UUID()
        var file: URL? = nil
        var name: String? = nil
        var importItem: UUID? = nil
    }

    private var canSearch: Bool {
        ![title, author, journal, pmid, doi].allSatisfy { $0.trimmingCharacters(in: .whitespaces).isEmpty }
    }

    var body: some View {
        VStack(spacing: 0) {
            form
                .tourAnchor("imports.form")
            Divider()
            // Fill the rest of the window, so the form stays pinned to the top.
            results
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .tourAnchor(hasResults ? "imports.results" : nil)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(Palette.page)
        // Drop PDFs anywhere on the page to import them.
        .dropDestination(for: URL.self) { urls, _ in
            let pdfs = urls.filter { $0.pathExtension.lowercased() == "pdf" }
            guard !pdfs.isEmpty else { return false }
            library.importPDFs(pdfs)
            return true
        } isTargeted: { dropTargeted = $0 }
        .overlay {
            if dropTargeted {
                RoundedRectangle(cornerRadius: 10)
                    .strokeBorder(Color.accentColor, style: StrokeStyle(lineWidth: 3, dash: [8, 5]))
                    .background(Color.accentColor.opacity(0.06))
                    .overlay(Label("Drop PDFs to import them", systemImage: "doc.badge.plus").font(.title3.weight(.semibold)))
                    .padding(8)
                    .allowsHitTesting(false)
            }
        }
        .sheet(item: $manual) { req in
            ManualPaperSheet(initialPDF: req.file, initialName: req.name,
                             onAdded: { if let item = req.importItem { library.dismissPDFImport(item) } },
                             onClose: { manual = nil })
        }
        .alert("Already in Collections", isPresented: Binding(get: { library.importNote != nil }, set: { if !$0 { library.importNote = nil } })) {
            Button("OK") {}
        } message: { Text(library.importNote ?? "") }
        .toolbar { ToolbarItem { TourButton(tour: Tours.imports) } }
        .navigationTitle("Imports")
        .navigationSubtitle("Search PubMed, bioRxiv and arXiv, or drop PDFs you already have")
    }

    private var hasResults: Bool {
        !library.pdfImports.isEmpty || !library.importResults.isEmpty || !library.importPreprints.isEmpty || !library.importArxiv.isEmpty
    }

    private var form: some View {
        VStack(alignment: .leading, spacing: 10) {
            Grid(alignment: .leading, horizontalSpacing: 10, verticalSpacing: 8) {
                GridRow {
                    field("Title", "Words in the title", $title)
                    field("Author", "Jared Rutter or Rutter J", $author)
                }
                GridRow {
                    field("Journal", "Mol Cell or Molecular Cell", $journal)
                    field("DOI", "10.1016/j.cell.2026.08.023, a doi.org link, or an arXiv id", $doi)
                }
                GridRow {
                    field("PMID", "One or more, e.g. 39812345, 40123456", $pmid)
                }
            }
            HStack(spacing: 10) {
                Button { search() } label: { Label("Search", systemImage: "magnifyingglass") }
                    .buttonStyle(.borderedProminent)
                    .keyboardShortcut(.defaultAction)
                    .disabled(!canSearch || library.importSearching)
                Button("Clear") {
                    title = ""; author = ""; journal = ""; pmid = ""; doi = ""
                    library.clearImports()
                }
                .disabled(!canSearch && library.importResults.isEmpty)
                if library.importSearching { ProgressView().controlSize(.small) }
                Divider().frame(height: 18)
                Button { choosePDFs() } label: { Label("Import PDFs…", systemImage: "doc.badge.plus") }
                    .help("Pick PDFs you already have (or drop them on this page). Each is matched to PubMed, bioRxiv or arXiv.")
                    .tourAnchor("imports.pdfs")
                Button { manual = ManualRequest() } label: { Label("Add manually…", systemImage: "square.and.pencil") }
                    .help("Add a technical report, thesis or anything else by typing its details (with its PDF if you have it)")
                    .tourAnchor("imports.manual")
                Spacer()
                Text("Fields are combined (all must match). Several DOIs match any of them. A PMID searches for just those papers.")
                    .font(.caption).foregroundStyle(.secondary)
            }
        }
        .padding(16)
    }

    /// A label cell and a text-field cell (two grid columns).
    @ViewBuilder private func field(_ label: String, _ prompt: String, _ text: Binding<String>) -> some View {
        Text(label).font(.callout.weight(.medium)).gridColumnAlignment(.trailing)
        TextField(label, text: text, prompt: Text(prompt))
            .textFieldStyle(.roundedBorder)
            .onSubmit { search() }
    }

    private func choosePDFs() {
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [.pdf]
        panel.allowsMultipleSelection = true
        panel.message = "Choose PDFs to import. Each is matched to its PubMed record."
        panel.prompt = "Import"
        if panel.runModal() == .OK { library.importPDFs(panel.urls) }
    }

    private func search() {
        guard canSearch, !library.importSearching else { return }
        Task { await library.searchImports(title: title, author: author, journal: journal, pmid: pmid, doi: doi) }
    }

    private var hasSearchResults: Bool { !library.importResults.isEmpty || !library.importPreprints.isEmpty || !library.importArxiv.isEmpty }

    @ViewBuilder private var results: some View {
        if !library.pdfImports.isEmpty || hasSearchResults {
            List {
                if !library.pdfImports.isEmpty { pdfSection }
                if let error = library.importError {
                    Label(error, systemImage: "exclamationmark.triangle").foregroundStyle(.orange)
                }
                if !library.importResults.isEmpty { searchSection }
                if !library.importPreprints.isEmpty { preprintSection }
                if !library.importArxiv.isEmpty { arxivSection }
                if library.importSearched && !library.importSearching && !hasSearchResults && library.importError == nil
                    && !library.pdfImports.isEmpty {
                    Text("No papers found on PubMed, bioRxiv or arXiv.").foregroundStyle(.secondary)
                }
            }
            .listStyle(.inset)
                .scrollContentBackground(.hidden)
                .background(Palette.page)
        } else if let error = library.importError {
            ContentUnavailableView("Search failed", systemImage: "exclamationmark.triangle", description: Text(error))
        } else if library.importSearching {
            ProgressView("Searching PubMed, bioRxiv and arXiv…").frame(maxWidth: .infinity, maxHeight: .infinity)
        } else if library.importSearched {
            ContentUnavailableView("No papers found", systemImage: "doc.text.magnifyingglass",
                                   description: Text("Nothing on PubMed, bioRxiv or arXiv. Try fewer title words, or check the author's spelling."))
        } else {
            ContentUnavailableView("Find a paper", systemImage: "square.and.arrow.down.on.square",
                                   description: Text("Fill in any of the fields above and press Return. PubMed, bioRxiv and arXiv are searched together. arXiv ids (e.g. 2401.12345) work in the DOI field."))
        }
    }

    /// bioRxiv preprints from the same search (Europe PMC). No PMIDs; duplicates are matched by DOI.
    @ViewBuilder private var preprintSection: some View {
        let list = library.importPreprints
        Section {
            ForEach(list) { paper in
                ImportRow(paper: paper)
                    .contextMenu {
                        Button("Open") { openWindow(id: "reader", value: paper.id) }
                        Button("Open on bioRxiv") { NSWorkspace.shared.open(paper.articleURL) }
                        Button("Copy DOI") {
                            NSPasteboard.general.clearContents()
                            NSPasteboard.general.setString(paper.doi, forType: .string)
                        }
                    }
            }
        } header: {
            SectionHeader(title: list.count >= 50 ? "bioRxiv preprints (first 50)" : "bioRxiv preprints",
                          count: list.count, symbol: "doc.text.fill", color: JournalID.biorxiv.accent)
        }
    }

    /// arXiv preprints from the same search (arXiv API). Duplicates are matched by DOI (10.48550/arXiv.…).
    @ViewBuilder private var arxivSection: some View {
        let list = library.importArxiv
        Section {
            ForEach(list) { paper in
                ImportRow(paper: paper)
                    .contextMenu {
                        Button("Open") { openWindow(id: "reader", value: paper.id) }
                        Button("Open on arXiv") { NSWorkspace.shared.open(paper.articleURL) }
                        Button("Copy arXiv ID") {
                            NSPasteboard.general.clearContents()
                            NSPasteboard.general.setString(paper.arxivID ?? paper.id, forType: .string)
                        }
                    }
            }
        } header: {
            SectionHeader(title: list.count >= 50 ? "arXiv preprints (first 50)" : "arXiv preprints",
                          count: list.count, symbol: "doc.text", color: JournalID.arxiv.accent)
        }
    }

    /// PDFs you dropped: identified ones (add one by one or all at once), ones still being read,
    /// and rejected ones with the reason.
    @ViewBuilder private var pdfSection: some View {
        let items = library.pdfImports
        let addable = library.importablePDFPapers.count
        Section {
            ForEach(items) { item in
                switch item.status {
                case .matched(let paper):
                    ImportRow(paper: paper, fromPDF: item.fileName)
                        .contextMenu {
                            Button("Open") { openWindow(id: "reader", value: paper.id) }
                            Button(paper.journal == .biorxiv ? "Open on bioRxiv" : paper.journal == .arxiv ? "Open on arXiv" : "Open on PubMed") { NSWorkspace.shared.open(paper.articleURL) }
                            Divider()
                            Button("Remove from list") { library.dismissPDFImport(item.id) }
                        }
                case .working:
                    HStack(spacing: 8) {
                        ProgressView().controlSize(.small)
                        Text("Reading \(item.fileName)…").foregroundStyle(.secondary)
                    }
                    .padding(.vertical, 6)
                case .rejected(let reason):
                    HStack(alignment: .top, spacing: 8) {
                        Image(systemName: "xmark.octagon.fill").foregroundStyle(.red)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(item.fileName).font(.callout.weight(.medium))
                            Text("Not imported: \(reason)").font(.caption).foregroundStyle(.secondary)
                        }
                        Spacer()
                        if let file = item.file {
                            Button("Add manually…") { manual = ManualRequest(file: file, name: item.fileName, importItem: item.id) }
                                .controlSize(.small)
                                .help("Type this paper's details yourself and add it with this PDF")
                        }
                        Button { library.dismissPDFImport(item.id) } label: { Image(systemName: "xmark.circle") }
                            .buttonStyle(.borderless).help("Remove from the list")
                    }
                    .opacity(item.file == nil ? 0.7 : 0.9)
                    .padding(.vertical, 6)
                }
            }
        } header: {
            HStack {
                SectionHeader(title: "From your PDFs", count: items.count, symbol: "doc.fill", color: .indigo)
                Spacer()
                Button { Task { await library.addAllImported() } } label: {
                    Label("Add all (\(addable))", systemImage: "bookmark.fill")
                }
                .buttonStyle(.borderedProminent)
                .controlSize(.small)
                .disabled(addable == 0)
                .help("Add every identified paper to Collections, with its PDF saved")
                Button("Clear") { library.clearPDFImports() }
                    .controlSize(.small)
            }
        }
    }

    @ViewBuilder private var searchSection: some View {
                let already = library.importResults.filter { library.isCollected($0) }.count
                Section {
                    ForEach(library.importResults) { paper in
                        ImportRow(paper: paper)
                            .contextMenu {
                                Button("Open") { openWindow(id: "reader", value: paper.id) }
                                Button("Open on PubMed") { NSWorkspace.shared.open(paper.articleURL) }
                                if let pmid = paper.knownPMID {
                                    Button("Copy PMID") {
                                        NSPasteboard.general.clearContents()
                                        NSPasteboard.general.setString(pmid, forType: .string)
                                    }
                                }
                            }
                    }
                } header: {
                    SectionHeader(title: library.importResults.count >= 100 ? "PubMed (first 100)" : "PubMed",
                                  count: library.importResults.count, symbol: "doc.text.magnifyingglass", color: .indigo)
                } footer: {
                    if already > 0 {
                        Text("\(already) already in Collections (matched by PMID or DOI).")
                            .font(.caption).foregroundStyle(.secondary)
                    }
                }
    }
}

/// One PubMed result: journal, date, PMID, title (opens the paper), authors, and Add to Collections.
private struct ImportRow: View {
    @Environment(Library.self) private var library
    @Environment(\.openWindow) private var openWindow
    @State private var hoveringTitle = false
    @State private var adding = false
    @AppStorage(TitleFont.key) private var titleFontChoice = TitleFont.charter.rawValue   // redraws on change
    /// Added from this row just now (so it says "Added", not "already in Collections").
    @State private var justAdded = false
    let paper: Paper
    /// Set for papers identified from a dropped PDF: its file name. Adding then also saves the PDF.
    var fromPDF: String? = nil

    var body: some View {
        let existing = library.collectedVersion(of: paper)
        HStack(alignment: .top, spacing: 12) {
            VStack(alignment: .leading, spacing: 5) {
                HStack(spacing: 6) {
                    Text(paper.displayJournal.uppercased())
                        .font(.caption.weight(.bold)).foregroundStyle(paper.journal.accent).lineLimit(1)
                    if let pmid = paper.knownPMID { Tag(text: "PMID \(pmid)", color: .indigo) }
                    if paper.journal == .biorxiv || paper.journal == .arxiv { Tag(text: "Preprint", color: paper.journal.accent) }
                    if paper.isOpenAccess { Tag(text: "Open access", color: .green) }
                    Spacer()
                    Text(paper.date).font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                }
                Text(paper.title)
                    .font(Palette.titleFont(16))
                    .foregroundStyle(hoveringTitle ? Color.accentColor : Palette.title)
                    .underline(hoveringTitle, color: .accentColor)
                    .pointerStyle(.link)
                    .onHover { hoveringTitle = $0 }
                    .textSelection(.enabled)
                    .simultaneousGesture(TapGesture().onEnded { openWindow(id: "reader", value: paper.id) })
                    .help("Open the paper")
                if !paper.authors.isEmpty {
                    Text(paper.authors.joined(separator: ", "))
                        .font(.system(size: 11)).foregroundStyle(Palette.authors).lineLimit(2)
                }
                if let fromPDF {
                    Label(fromPDF, systemImage: "doc.fill").font(.caption2).foregroundStyle(.tertiary).lineLimit(1)
                }
            }
            Group {
                if adding {
                    ProgressView().controlSize(.small)
                } else if fromPDF != nil, let existing, !library.isSaved(existing) {
                    // Already collected but without a PDF: give it this one.
                    Button {
                        adding = true
                        Task { await library.addImported(paper); adding = false; justAdded = true }
                    } label: { Label("Attach PDF", systemImage: "paperclip") }
                    .buttonStyle(.bordered)
                    .help("Already in Collections without a PDF. Saves this PDF to it.")
                } else if justAdded, existing != nil {
                    Label("Added", systemImage: "checkmark.circle.fill")
                        .foregroundStyle(.green)
                        .help("Added to Collections")
                } else if let existing {
                    VStack(alignment: .trailing, spacing: 2) {
                        Label("Already in Collections", systemImage: "bookmark.fill")
                            .foregroundStyle(.orange)
                        if existing.id != paper.id {
                            // Matched another copy (same PMID or DOI): say which.
                            Text("as “\(existing.title)”").font(.caption2).foregroundStyle(.secondary)
                                .lineLimit(2).multilineTextAlignment(.trailing).frame(maxWidth: 220, alignment: .trailing)
                        }
                    }
                    .help(existing.id == paper.id ? "Already in Collections"
                          : "Already in Collections as “\(existing.title)” (same PMID or DOI), so it won't be added twice")
                } else {
                    Button {
                        if fromPDF != nil {
                            adding = true
                            Task { await library.addImported(paper); adding = false; justAdded = true }
                        } else {
                            library.addToCollection(paper)
                            justAdded = true
                        }
                    } label: {
                        Label("Add to Collections", systemImage: "bookmark")
                    }
                    .buttonStyle(.bordered)
                    .help(fromPDF != nil ? "Add to Collections and save this PDF" : "Add to Collections")
                }
            }
            .font(.callout)
            .frame(minWidth: 150, alignment: .trailing)
        }
        .padding(.vertical, 6)
    }
}
