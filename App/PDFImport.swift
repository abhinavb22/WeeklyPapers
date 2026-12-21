import Foundation

/// One PDF dropped on the Imports page and what became of it.
struct PDFImportItem: Identifiable {
    enum Status {
        case working
        case matched(Paper)       // identified; its PDF is in tmp/ under the paper
        case rejected(String)     // couldn't be identified with confidence (reason)
    }
    let id = UUID()
    let fileName: String
    var status: Status = .working
    /// Rejected PDFs keep their staged copy, so they can be added by hand ("Add manually…").
    var file: URL?

    var paper: Paper? { if case .matched(let p) = status { p } else { nil } }
}

/// Importing papers from PDFs you already have: each PDF is identified by its DOI (or, failing that,
/// its own title field) against PubMed, and only accepted when the PubMed title really appears on
/// its first page. Anything else is rejected rather than guessed.
extension Library {

    /// Starts importing these PDFs. Call while the dropped files are accessible: each is copied
    /// into the app's temporary folder straight away, then identified in the background.
    func importPDFs(_ urls: [URL]) {
        let fm = FileManager.default
        let staging = fm.temporaryDirectory.appendingPathComponent("pdf-import", isDirectory: true)
        try? fm.createDirectory(at: staging, withIntermediateDirectories: true)
        for url in urls where url.pathExtension.lowercased() == "pdf" {
            let access = url.startAccessingSecurityScopedResource()
            defer { if access { url.stopAccessingSecurityScopedResource() } }
            let copy = staging.appendingPathComponent(UUID().uuidString + ".pdf")
            var item = PDFImportItem(fileName: url.lastPathComponent)
            do {
                try fm.copyItem(at: url, to: copy)
            } catch {
                item.status = .rejected("Couldn't read the file: \(error.localizedDescription)")
                pdfImports.insert(item, at: 0)
                continue
            }
            pdfImports.insert(item, at: 0)
            let id = item.id
            let name = url.lastPathComponent
            Task { await identify(copy, item: id, fileName: name) }
        }
    }

    private func identify(_ file: URL, item id: UUID, fileName: String) async {
        let status = await identifyStatus(file, fileName: fileName)
        if let i = pdfImports.firstIndex(where: { $0.id == id }) {
            pdfImports[i].status = status
            if case .rejected = status { pdfImports[i].file = file; return }   // kept for "Add manually…"
        }
        try? FileManager.default.removeItem(at: file)
    }

    private func identifyStatus(_ file: URL, fileName: String) async -> PDFImportItem.Status {
        guard let reading = await Task.detached(operation: { PDFIdentifier.read(file, fileName: fileName) }).value else {
            return .rejected("Not a readable PDF.")
        }
        guard reading.hasText else { return .rejected("No readable text (a scanned PDF?).") }
        let client = PubMedClient()

        // 1. By DOI (the first few candidates; the title check guards against a quoted DOI).
        var notInPubMed: String?
        var wrongTitle: String?
        for doi in reading.dois.prefix(3) where !doi.lowercased().hasPrefix("10.48550/arxiv.") {   // arXiv DOIs: step 2
            // PubMed first, then bioRxiv preprints (same title check for both).
            let found: Paper?
            if let p = try? await client.paper(forDOI: doi) { found = p }
            else if PubMedClient.isPreprintDOI(doi) { found = try? await client.preprint(forDOI: doi) }
            else { found = nil }
            guard let paper = found else { notInPubMed = notInPubMed ?? doi; continue }
            if PDFIdentifier.titleMatches(paper.title, in: reading) { return accept(paper, file: file) }
            wrongTitle = wrongTitle ?? doi
        }

        // 2. arXiv: an id from the PDF (its "arXiv:…" stamp, a link, the arXiv DOI or the file name), looked
        //    up on arXiv, with the same title check. One request per PDF.
        let arxiv = ArXivClient()
        var arxivWrongTitle: String?
        if !reading.arxivIDs.isEmpty,
           let found = try? await arxiv.search(title: "", author: "", journal: "", doi: reading.arxivIDs.prefix(3).joined(separator: " ")) {
            if let paper = found.first(where: { PDFIdentifier.titleMatches($0.title, in: reading) }) { return accept(paper, file: file) }
            arxivWrongTitle = reading.arxivIDs.first
        }

        // 3. No usable DOI: the PDF's own title field, searched on PubMed, accepted only if (nearly) identical.
        if let title = reading.metadataTitle,
           let results = try? await client.searchFields(title: title, author: "", journal: "", pmid: ""),
           let paper = results.prefix(5).first(where: { PDFIdentifier.sameTitle($0.title, title) && PDFIdentifier.titleMatches($0.title, in: reading) }) {
            return accept(paper, file: file)
        }

        // 4. …and on arXiv, when the PDF had no arXiv id.
        if reading.arxivIDs.isEmpty, let title = reading.metadataTitle,
           let results = try? await arxiv.search(title: title, author: "", journal: "", doi: ""),
           let paper = results.prefix(5).first(where: { PDFIdentifier.sameTitle($0.title, title) && PDFIdentifier.titleMatches($0.title, in: reading) }) {
            return accept(paper, file: file)
        }

        if let id = arxivWrongTitle { return .rejected("Found arXiv \(id), but that paper's title isn't on this PDF's first page.") }
        if let doi = wrongTitle { return .rejected("Found DOI \(doi), but that paper's title isn't on this PDF's first page.") }
        if let doi = notInPubMed { return .rejected("DOI \(doi) isn't in PubMed, bioRxiv, medRxiv or arXiv (another preprint server, or a journal PubMed doesn't cover?).") }
        return .rejected("Couldn't find a DOI, an arXiv id or a title that matches a PubMed, bioRxiv, medRxiv or arXiv paper.")
    }

    /// Keeps the PDF (in tmp/ under the paper's name) so it opens in the reader and can be saved.
    private func accept(_ paper: Paper, file: URL) -> PDFImportItem.Status {
        do {
            _ = try importPDF(file, for: paper)
            return .matched(paper)
        } catch {
            return .rejected("Identified as “\(paper.title)”, but the PDF couldn't be kept: \(error.localizedDescription)")
        }
    }

    // MARK: Adding

    /// Adds an identified paper to Collections and saves its PDF into Papers/ (so it's Saved too).
    /// If the paper is already collected without a PDF, the PDF is attached to that copy.
    func addImported(_ paper: Paper) async {
        if let existing = collectedVersion(of: paper) {
            guard !isSaved(existing) else { return }
            if existing.id != paper.id { _ = try? importPDF(tmpFile(for: paper), for: existing) }
            await saveFile(existing)
        } else {
            await saveFile(paper)   // copies tmp → Papers/ and adds to Collections
            refreshFromEuropePMC(paper)
        }
    }

    /// Matched papers that "Add all" would add or attach a PDF to.
    var importablePDFPapers: [Paper] {
        pdfImports.compactMap(\.paper).filter { p in
            guard let existing = collectedVersion(of: p) else { return true }
            return !isSaved(existing)
        }
    }

    func addAllImported() async {
        for p in importablePDFPapers { await addImported(p) }
    }

    func dismissPDFImport(_ id: UUID) {
        for item in pdfImports where item.id == id { if let f = item.file { try? FileManager.default.removeItem(at: f) } }
        pdfImports.removeAll { $0.id == id }
    }

    func clearPDFImports() {
        let done = pdfImports.filter { if case .working = $0.status { false } else { true } }
        for item in done { if let f = item.file { try? FileManager.default.removeItem(at: f) } }
        let ids = Set(done.map(\.id))
        pdfImports.removeAll { ids.contains($0.id) }
    }
}
