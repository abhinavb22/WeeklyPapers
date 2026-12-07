import Foundation
import PDFKit

/// What you type in "Add manually" (technical reports, theses, anything not in PubMed, bioRxiv or arXiv).
struct ManualPaperDraft {
    var title = ""
    var authors = ""          // one per line, or separated by semicolons
    var date = ""             // "2024", "2024-03" or "2024-03-15"
    var source = ""           // institution / series, e.g. "NASA Technical Report"
    var type = "Technical report"
    var link = ""
    var doi = ""
    var abstract = ""
    var pdf: URL?             // a staged copy the app can read

    static let types = ["Technical report", "Thesis", "White paper", "Working paper", "Book chapter", "Preprint",
                        "Review", "Dataset", "Presentation", "Other"]

    var authorList: [String] {
        authors.split(whereSeparator: { $0 == ";" || $0.isNewline })
            .map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
    }

    /// "2024", "2024-03" or "2024-03-15" as typed (also with / or .); otherwise nil.
    var normalisedDate: String? {
        let d = date.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: "/", with: "-").replacingOccurrences(of: ".", with: "-")
        guard d.range(of: #"^(19|20)\d{2}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?)?$"#, options: .regularExpression) != nil else { return nil }
        return d
    }

    var isValid: Bool {
        !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && (date.trimmingCharacters(in: .whitespaces).isEmpty || normalisedDate != nil)
    }

    /// Fills empty fields from a PDF's own metadata (title, author, year) and a DOI on its first pages.
    mutating func prefill(from url: URL) {
        guard let doc = PDFDocument(url: url) else { return }
        let attrs = doc.documentAttributes ?? [:]
        if title.isEmpty, let reading = PDFIdentifier.read(url), let t = reading.metadataTitle { title = t }
        if authors.isEmpty, let a = attrs[PDFDocumentAttribute.authorAttribute] as? String,
           !a.trimmingCharacters(in: .whitespaces).isEmpty, !a.lowercased().contains("microsoft") {
            authors = a.replacingOccurrences(of: " and ", with: "; ").replacingOccurrences(of: ",", with: ";")
        }
        if date.isEmpty, let created = attrs[PDFDocumentAttribute.creationDateAttribute] as? Date {
            date = String(Calendar.current.component(.year, from: created))
        }
        if doi.isEmpty, let reading = PDFIdentifier.read(url), let d = reading.dois.first { doi = d }
    }
}

extension Library {
    /// A copy of a chosen or dropped PDF in the app's temporary folder (readable after the drop ends).
    func stageForManualAdd(_ url: URL) -> URL? {
        let fm = FileManager.default
        let staging = fm.temporaryDirectory.appendingPathComponent("pdf-import", isDirectory: true)
        try? fm.createDirectory(at: staging, withIntermediateDirectories: true)
        let access = url.startAccessingSecurityScopedResource()
        defer { if access { url.stopAccessingSecurityScopedResource() } }
        let copy = staging.appendingPathComponent(UUID().uuidString + ".pdf")
        return (try? fm.copyItem(at: url, to: copy)) != nil ? copy : nil
    }

    /// Adds a hand-entered paper to Collections. With a PDF it's saved into Papers/ too.
    /// Returns the paper in Collections, and whether it was already there (same DOI).
    @discardableResult
    func addManualPaper(_ d: ManualPaperDraft) async throws -> (paper: Paper, existed: Bool) {
        let authors = d.authorList
        let first = authors.first ?? ""
        let surname = first.contains(",") ? String(first.split(separator: ",")[0]) : first.split(separator: " ").last.map(String.init)
        let doi = PubMedClient.dois(in: d.doi).first
        let source = d.source.trimmingCharacters(in: .whitespaces)
        let abstract = d.abstract.trimmingCharacters(in: .whitespacesAndNewlines)
        let link = d.link.trimmingCharacters(in: .whitespaces)
        var paper = Paper(
            id: "manual-" + UUID().uuidString.prefix(8).lowercased(),
            journal: .manual,
            title: d.title.trimmingCharacters(in: .whitespacesAndNewlines),
            authors: authors,
            firstAuthorFamily: surname?.trimmingCharacters(in: .whitespaces),
            date: d.normalisedDate ?? Self.isoDay(.now),
            isOpenAccess: false,   // unknown; Email sends the link unless you attach the PDF yourself
            pages: nil,
            crossrefAbstract: abstract.isEmpty ? nil : abstract,
            feedType: d.type,
            feedSummary: nil,
            pii: nil,
            journalName: source.isEmpty ? d.type : source,
            storedDOI: doi
        )
        paper.link = link.isEmpty ? nil : (link.contains("://") ? link : "https://" + link)

        // Same DOI as something already collected: attach the PDF there instead of adding twice.
        if let existing = collectedVersion(of: paper) {
            if let pdf = d.pdf, !isSaved(existing) {
                _ = try importPDF(pdf, for: existing)
                await saveFile(existing)
            }
            return (existing, true)
        }
        if let pdf = d.pdf {
            _ = try importPDF(pdf, for: paper)
            if await saveFile(paper) == nil {
                addToCollection(paper)   // saving failed (folder?): still collect it; the PDF stays in tmp/
            }
        } else {
            addToCollection(paper)
        }
        paper = collectedVersion(of: paper) ?? paper
        return (paper, false)
    }
}
