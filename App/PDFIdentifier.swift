import Foundation
import PDFKit

/// Reads a PDF to find out which paper it is: its DOI (from the metadata or the first pages) and
/// a check that a candidate title really appears on its first page. Self-contained (PDFKit and
/// Foundation only) so it can run off the main thread.
struct PDFIdentifier {
    /// What was read from one PDF.
    struct Reading {
        var text: String            // first pages, normalised for matching
        var dois: [String]          // candidate DOIs, best first
        var metadataTitle: String?  // the PDF's own title field, if it looks like a real title
        var arxivIDs: [String] = [] // arXiv ids (from the "arXiv:…" stamp, links, the arXiv DOI or the file name)
        var hasText: Bool { !text.isEmpty }
    }

    /// Reads metadata and the text of the first `pages` pages.
    /// `fileName`: the original name (arXiv downloads are named like "2401.12345v2.pdf").
    static func read(_ url: URL, pages: Int = 2, fileName: String? = nil) -> Reading? {
        guard let doc = PDFDocument(url: url) else { return nil }
        let attrs = doc.documentAttributes ?? [:]
        let meta = [PDFDocumentAttribute.titleAttribute, .subjectAttribute, .keywordsAttribute]
            .compactMap { attrs[$0] as? String }.joined(separator: " ")
        var raw = ""
        for i in 0..<min(pages, doc.pageCount) {
            raw += (doc.page(at: i)?.string ?? "") + "\n"
        }
        let dois = dedupe(findDOIs(in: meta) + findDOIs(in: raw))
        var title = (attrs[PDFDocumentAttribute.titleAttribute] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
        // Skip junk titles ("Microsoft Word - draft3.docx", "untitled", file names).
        if let t = title, words(of: t).count < 4 || t.lowercased().hasSuffix(".pdf") || t.lowercased().contains("microsoft word") {
            title = nil
        }
        var arxiv = findArxivIDs(in: meta + "\n" + raw)
        if let fileName, let m = fileName.range(of: #"^(\d{4}\.\d{4,5})(v\d+)?(\.pdf)?$"#, options: [.regularExpression, .caseInsensitive]) {
            let id = String(fileName[m]).replacingOccurrences(of: #"(v\d+)?(\.pdf)?$"#, with: "", options: [.regularExpression, .caseInsensitive])
            if !arxiv.contains(id) { arxiv.append(id) }
        }
        return Reading(text: normalise(raw), dois: dois, metadataTitle: title, arxivIDs: arxiv)
    }

    // MARK: DOIs

    private static let doiRegex = try! NSRegularExpression(pattern: #"10\.\d{4,9}/[^\s"<>]+"#, options: [])

    /// DOIs in the text; ones written right after "doi" or "doi.org/" come first.
    static func findDOIs(in text: String) -> [String] {
        let ns = text as NSString
        var labelled: [String] = [], other: [String] = []
        for m in doiRegex.matches(in: text, range: NSRange(location: 0, length: ns.length)) {
            var doi = ns.substring(with: m.range)
            while let last = doi.last, ".,;:)]}'".contains(last) { doi.removeLast() }
            // Unbalanced "(" left at the end, e.g. "10.1016/S0092-8674(23)00123-4" is fine, "…4(" isn't.
            if doi.filter({ $0 == "(" }).count < doi.filter({ $0 == ")" }).count, doi.hasSuffix(")") { doi.removeLast() }
            let before = ns.substring(with: NSRange(location: max(0, m.range.location - 12), length: min(12, m.range.location))).lowercased()
            if before.contains("doi") { labelled.append(doi) } else { other.append(doi) }
        }
        return labelled + other
    }

    // MARK: arXiv ids

    /// Only ids that are clearly marked as arXiv: "arXiv:2401.12345v2", "arxiv.org/abs/…", "10.48550/arXiv.…"
    /// (new "2401.12345" and old "hep-th/0601001" styles). Version suffixes are dropped.
    private static let arxivRegex = try! NSRegularExpression(
        pattern: #"(?i)(?:arxiv\s*:\s*|arxiv\.org/(?:abs|pdf)/|10\.48550/arxiv\.)(\d{4}\.\d{4,5}|[a-z\-]+(?:\.[a-z]{2})?/\d{7})(?:v\d+)?"#)

    static func findArxivIDs(in text: String) -> [String] {
        let ns = text as NSString
        var out: [String] = []
        for m in arxivRegex.matches(in: text, range: NSRange(location: 0, length: ns.length)) {
            let id = ns.substring(with: m.range(at: 1))
            if !out.contains(id) { out.append(id) }
        }
        return out
    }

    private static func dedupe(_ list: [String]) -> [String] {
        var seen = Set<String>()
        return list.filter { seen.insert($0.lowercased()).inserted }
    }

    // MARK: Title check

    /// Lowercase letters and digits only, ligatures expanded, words broken by end-of-line hyphens joined.
    static func normalise(_ s: String) -> String {
        let joined = s.precomposedStringWithCompatibilityMapping
            .replacingOccurrences(of: "-\n", with: "")
            .replacingOccurrences(of: "\u{00AD}", with: "")   // soft hyphen
        let folded = joined.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: Locale(identifier: "en_US_POSIX"))
        return String(folded.map { $0.isLetter || $0.isNumber ? $0 : " " })
            .split(separator: " ").joined(separator: " ")
    }

    static func words(of s: String) -> [String] {
        normalise(s).split(separator: " ").map(String.init)
    }

    /// True when (nearly) all of the title's words appear in the PDF's first pages.
    static func titleMatches(_ title: String, in reading: Reading, threshold: Double = 0.8) -> Bool {
        let titleWords = words(of: title).filter { $0.count >= 3 }
        guard !titleWords.isEmpty else { return false }
        let textWords = Set(reading.text.split(separator: " ").map(String.init))
        let found = titleWords.filter { textWords.contains($0) }.count
        return Double(found) / Double(titleWords.count) >= threshold
    }

    /// True when two titles are the same apart from punctuation/case (or nearly: ≥90% shared words both ways).
    static func sameTitle(_ a: String, _ b: String) -> Bool {
        let wa = words(of: a), wb = words(of: b)
        if wa == wb { return true }
        let sa = Set(wa), sb = Set(wb)
        guard !sa.isEmpty, !sb.isEmpty else { return false }
        let shared = Double(sa.intersection(sb).count)
        return shared / Double(sa.count) >= 0.9 && shared / Double(sb.count) >= 0.9
    }
}
