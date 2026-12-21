import Foundation
import UniformTypeIdentifiers
#if os(macOS)
import AppKit
#else
import UIKit
#endif

/// Citation details for every paper in Collections, kept on disk as CSL-JSON (the format Zotero, Mendeley
/// and citation processors use) in <Weekly Papers folder>/Citations/citations.json. Filled from the DOI
/// (doi.org, which answers with the publisher's Crossref/DataCite record: volume, issue, pages…), or from
/// what the app knows when there's no DOI or the lookup fails. Only the DOI is sent.
struct CitationRecord: Codable, Equatable {
    struct Name: Codable, Equatable {
        var family: String?
        var given: String?
        var literal: String?   // a group author, e.g. "The UK Biobank Consortium"
    }

    var id: String
    var type: String = "article-journal"
    var title: String = ""
    var author: [Name] = []
    var containerTitle: String?
    var containerTitleShort: String?
    var issued: [Int] = []   // year, month, day (as known)
    var volume: String?
    var issue: String?
    var page: String?
    var DOI: String?
    var PMID: String?
    var PMCID: String?
    var URL: String?
    var abstract: String?
    var publisher: String?
    /// "doi" when it came from the DOI record, "local" when built from the app's own data. Not CSL; ignored by importers.
    var source: String = "local"
    var checked: Date?

    enum CodingKeys: String, CodingKey {
        case id, type, title, author, volume, issue, page, DOI, PMID, PMCID, URL, abstract, publisher, source, checked
        case containerTitle = "container-title", containerTitleShort = "container-title-short", issued
    }
    private struct DateParts: Codable { var dateParts: [[Int]]; enum CodingKeys: String, CodingKey { case dateParts = "date-parts" } }

    init(id: String) { self.id = id }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        func str(_ k: CodingKeys) -> String? {
            // Publishers' records are loose: a string, a list of strings or a number.
            if let s = try? c.decode(String.self, forKey: k) { return s.isEmpty ? nil : s }
            if let a = try? c.decode([String].self, forKey: k) { return a.first }
            if let n = try? c.decode(Int.self, forKey: k) { return String(n) }
            return nil
        }
        id = str(.id) ?? UUID().uuidString
        type = str(.type) ?? "article-journal"
        title = (str(.title) ?? "").replacingOccurrences(of: #"<[^>]+>"#, with: "", options: .regularExpression)
        author = (try? c.decode([Name].self, forKey: .author)) ?? []
        containerTitle = str(.containerTitle)
        containerTitleShort = str(.containerTitleShort)
        issued = (try? c.decode(DateParts.self, forKey: .issued))?.dateParts.first ?? []
        volume = str(.volume); issue = str(.issue); page = str(.page)
        DOI = str(.DOI); PMID = str(.PMID); PMCID = str(.PMCID); URL = str(.URL)
        abstract = str(.abstract)?.replacingOccurrences(of: #"<[^>]+>"#, with: "", options: .regularExpression)
        publisher = str(.publisher)
        source = str(.source) ?? "doi"
        checked = try? c.decode(Date.self, forKey: .checked)
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id)
        try c.encode(type, forKey: .type)
        try c.encode(title, forKey: .title)
        try c.encode(author, forKey: .author)
        try c.encodeIfPresent(containerTitle, forKey: .containerTitle)
        try c.encodeIfPresent(containerTitleShort, forKey: .containerTitleShort)
        if !issued.isEmpty { try c.encode(DateParts(dateParts: [issued]), forKey: .issued) }
        try c.encodeIfPresent(volume, forKey: .volume)
        try c.encodeIfPresent(issue, forKey: .issue)
        try c.encodeIfPresent(page, forKey: .page)
        try c.encodeIfPresent(DOI, forKey: .DOI)
        try c.encodeIfPresent(PMID, forKey: .PMID)
        try c.encodeIfPresent(PMCID, forKey: .PMCID)
        try c.encodeIfPresent(URL, forKey: .URL)
        try c.encodeIfPresent(abstract, forKey: .abstract)
        try c.encodeIfPresent(publisher, forKey: .publisher)
        try c.encode(source, forKey: .source)
        try c.encodeIfPresent(checked, forKey: .checked)
    }

    var year: Int? { issued.first }
    var month: Int? { issued.count > 1 ? issued[1] : nil }
    var day: Int? { issued.count > 2 ? issued[2] : nil }
    var journal: String { containerTitle ?? publisher ?? "" }
    var firstFamily: String { author.first.map { $0.family ?? $0.literal ?? "" } ?? "" }
}

// MARK: - Store

@MainActor
final class CitationStore {
    static let shared = CitationStore()
    private(set) var records: [String: CitationRecord] = [:]
    private var loadedFrom: URL?
    private var syncing = false
    private var pending: Task<Void, Never>?

    func file(in folder: URL) -> URL { folder.appendingPathComponent("Citations/citations.json") }

    func load(from folder: URL) {
        let url = file(in: folder)
        guard loadedFrom != url else { return }
        loadedFrom = url
        guard let data = try? Data(contentsOf: url) else { records = [:]; return }
        let dec = JSONDecoder(); dec.dateDecodingStrategy = .iso8601
        let list = (try? dec.decode([CitationRecord].self, from: data)) ?? []
        records = Dictionary(list.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
    }

    func save(to folder: URL) {
        let url = file(in: folder)
        try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        let enc = JSONEncoder(); enc.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]; enc.dateEncodingStrategy = .iso8601
        let list = records.values.sorted { ($0.firstFamily, $0.year ?? 0) < ($1.firstFamily, $1.year ?? 0) }
        if let data = try? enc.encode(list) { try? data.write(to: url, options: .atomic) }
    }

    func set(_ r: CitationRecord) { records[r.id] = r }
    func remove(_ id: String) { records[id] = nil }

    /// Looks the DOI up at doi.org as CSL-JSON (Crossref or DataCite answer).
    nonisolated static func fetch(doi: String) async -> CitationRecord? {
        guard let path = doi.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed),
              let url = Foundation.URL(string: "https://doi.org/" + path) else { return nil }
        var req = URLRequest(url: url, timeoutInterval: 20)
        req.setValue("application/vnd.citationstyles.csl+json", forHTTPHeaderField: "Accept")
        req.setValue("WeeklyPapers/1.0 (macOS)", forHTTPHeaderField: "User-Agent")
        guard let (data, response) = try? await URLSession.shared.data(for: req),
              (response as? HTTPURLResponse)?.statusCode == 200 else { return nil }
        return try? JSONDecoder().decode(CitationRecord.self, from: data)
    }

    /// Runs one sync at a time; a request while one runs starts another afterwards.
    func scheduleSync(_ work: @escaping @MainActor () async -> Void) {
        pending?.cancel()
        pending = Task { @MainActor in
            try? await Task.sleep(for: .seconds(2))
            guard !Task.isCancelled else { return }
            while syncing { try? await Task.sleep(for: .milliseconds(300)) }
            syncing = true
            await work()
            syncing = false
        }
    }
}

extension Library {
    /// The citation record for a paper: the stored one, or one built from what the app knows.
    func citation(for p: Paper) -> CitationRecord {
        let store = CitationStore.shared
        store.load(from: downloadFolder)
        let id = (collectedVersion(of: p) ?? p).id
        if var r = store.records[id] { r.id = id; return merged(r, with: p) }
        return localCitation(p)
    }

    /// Makes sure every paper in Collections has a stored citation (looking up DOIs it hasn't got yet, or
    /// that failed more than a week ago), drops papers no longer collected, and writes the file.
    func syncCitations(only papers: [Paper]? = nil) async {
        let store = CitationStore.shared
        store.load(from: downloadFolder)
        let targets = papers?.map { collectedVersion(of: $0) ?? $0 } ?? Array(collected.values)
        var changed = false
        if papers == nil {
            for id in store.records.keys where collected[id] == nil { store.remove(id); changed = true }
        }
        for p in targets {
            let existing = store.records[p.id]
            let stale = existing.map { $0.source != "doi" && ($0.checked ?? .distantPast) < .now.addingTimeInterval(-7 * 86400) } ?? true
            guard stale else { continue }
            var record = localCitation(p)
            if !p.doi.isEmpty, var found = await CitationStore.fetch(doi: p.doi) {
                found.id = p.id
                found.source = "doi"
                record = merged(found, with: p)
                try? await Task.sleep(for: .milliseconds(150))   // gentle on doi.org
            }
            record.checked = .now
            if record != existing { store.set(record); changed = true }
        }
        if changed { store.save(to: downloadFolder) }
    }

    /// The citation for one paper, looking its DOI up first if needed (stored when it's in Collections).
    func citationLookingUp(_ p: Paper) async -> CitationRecord {
        if isCollected(p) {
            await syncCitations(only: [p])
            return citation(for: p)
        }
        CitationStore.shared.load(from: downloadFolder)
        if let stored = CitationStore.shared.records[p.id] { return stored }
        if !p.doi.isEmpty, var found = await CitationStore.fetch(doi: p.doi) {
            found.id = p.id
            found.source = "doi"
            return merged(found, with: p)
        }
        return localCitation(p)
    }

    func scheduleCitationSync() {
        CitationStore.shared.scheduleSync { [weak self] in await self?.syncCitations() }
    }

    /// Adds what the DOI record lacks from the app's own data (PMID, PMCID, abstract, link).
    private func merged(_ r: CitationRecord, with p: Paper) -> CitationRecord {
        var r = r
        if r.PMID == nil { r.PMID = p.knownPMID }
        if r.PMCID == nil { r.PMCID = p.pmcid }
        if r.abstract == nil, let a = p.crossrefAbstract, !a.isEmpty { r.abstract = a }
        if r.containerTitleShort == nil { r.containerTitleShort = p.journalName }
        if r.URL == nil { r.URL = p.articleURL.absoluteString }
        if r.title.isEmpty { r.title = p.title }
        if r.author.isEmpty { r.author = localCitation(p).author }
        if r.issued.isEmpty { r.issued = localCitation(p).issued }
        return r
    }

    /// A citation from the paper's own details (hand-added papers, or when the DOI lookup fails).
    func localCitation(_ p: Paper) -> CitationRecord {
        var r = CitationRecord(id: p.id)
        r.title = p.title
        let names = p.authorDetails ?? p.authors.map { AuthorName(fullName: $0) }
        r.author = names.map { n in
            n.family.isEmpty ? .init(literal: n.given) : .init(family: n.family, given: n.given.isEmpty ? nil : n.given)
        }
        r.issued = p.date.split(separator: "-").compactMap { Int($0) }
        r.containerTitle = p.journal == .manual ? (p.journalName ?? nil) : p.displayJournal
        r.containerTitleShort = p.journalName
        if let pages = p.pages, !pages.isEmpty { r.page = pages }
        r.DOI = p.doi.isEmpty ? nil : p.doi
        r.PMID = p.knownPMID
        r.PMCID = p.pmcid
        r.URL = p.link ?? p.articleURL.absoluteString
        r.abstract = p.crossrefAbstract
        switch p.journal {
        case .manual:
            let t = (p.feedType ?? "").lowercased()
            r.type = t.contains("thesis") ? "thesis" : t.contains("chapter") ? "chapter" : t.contains("dataset") ? "dataset"
                : t.contains("preprint") ? "article" : t.contains("review") ? "article-journal" : "report"
            r.publisher = p.journalName
            if r.type != "article-journal" { r.containerTitle = nil }
        case .arxiv, .biorxiv, .medrxiv:
            r.type = "article"
            r.containerTitle = p.journal.name
        default:
            r.type = "article-journal"
        }
        return r
    }
}

// MARK: - Formats

enum CitationFormat: String, CaseIterable, Identifiable {
    case ris, bibtex, csl, nature, hhmi, cell, science, apa, nlm
    var id: String { rawValue }

    var title: String {
        switch self {
        case .ris: "RIS (EndNote, Zotero, Mendeley…)"
        case .bibtex: "BibTeX (LaTeX, Zotero, BibDesk…)"
        case .csl: "CSL-JSON (Zotero, citation tools)"
        case .nature: "Nature style"
        case .hhmi: "HHMI compliant (Nature style, no journal names)"
        case .cell: "Cell style"
        case .science: "Science style"
        case .apa: "APA (7th edition)"
        case .nlm: "NLM (PubMed / Vancouver)"
        }
    }
    var isStyle: Bool { ![.ris, .bibtex, .csl].contains(self) }
    /// The style the " button copies in (Citations menu).
    static let defaultKey = "defaultCitationStyle"

    var shortTitle: String {
        switch self {
        case .ris: "RIS"
        case .bibtex: "BibTeX"
        case .csl: "CSL-JSON"
        case .nature: "Nature"
        case .hhmi: "HHMI"
        case .cell: "Cell"
        case .science: "Science"
        case .apa: "APA"
        case .nlm: "NLM"
        }
    }

    /// Puts citations on the clipboard: styles as rich text (italic journals) plus plain text.
    @MainActor func copyToClipboard(_ records: [CitationRecord]) {
        #if os(macOS)
        let pb = NSPasteboard.general
        pb.clearContents()
        #endif
        if isStyle {
            var attr = formatted(records)
            // One citation: no "1." and no trailing new line.
            if records.count == 1 {
                let m = NSMutableAttributedString(attributedString: attr)
                if let r = m.string.range(of: #"^\d+\. "#, options: .regularExpression) {
                    m.deleteCharacters(in: NSRange(r, in: m.string))
                }
                while m.string.hasSuffix("\n") { m.deleteCharacters(in: NSRange(location: m.length - 1, length: 1)) }
                attr = m
            }
            let rtf = try? attr.data(from: NSRange(location: 0, length: attr.length), documentAttributes: [.documentType: NSAttributedString.DocumentType.rtf])
            #if os(macOS)
            if let rtf { pb.setData(rtf, forType: .rtf) }
            pb.setString(attr.string, forType: .string)
            #else
            var item: [String: Any] = [UTType.utf8PlainText.identifier: attr.string]
            if let rtf { item[UTType.rtf.identifier] = rtf }
            UIPasteboard.general.items = [item]
            #endif
        } else {
            Platform.copy(text(records))
        }
    }
    var fileExtension: String {
        switch self {
        case .ris: "ris"
        case .bibtex: "bib"
        case .csl: "json"
        default: "rtf"
        }
    }

    /// The file / clipboard text for data formats.
    func text(_ records: [CitationRecord]) -> String {
        switch self {
        case .ris: CitationWriter.ris(records)
        case .bibtex: CitationWriter.bibtex(records)
        case .csl: CitationWriter.csl(records)
        default: formatted(records).string
        }
    }

    /// A reference list in a journal's style (italic journal names etc.).
    func formatted(_ records: [CitationRecord], size: CGFloat = 12) -> NSAttributedString {
        CitationWriter.styled(records, style: self, size: size)
    }
}

enum CitationWriter {
    // MARK: Names

    static func initials(_ given: String?, dots: Bool, spaced: Bool) -> String {
        guard let given, !given.isEmpty else { return "" }
        let words = given.replacingOccurrences(of: ".", with: " ").split(whereSeparator: { $0 == " " })
        var parts: [String] = []
        for w in words {
            // "VK" from Europe PMC: already initials.
            if w.count <= 3, w == w.uppercased(), w.allSatisfy(\.isLetter) {
                parts += w.map { String($0) }
            } else {
                // Hyphenated names: Jean-Luc → J.-L.
                let hy = w.split(separator: "-").compactMap { $0.first.map(String.init) }
                parts.append(hy.joined(separator: dots ? ".-" : "-"))
            }
        }
        let sep = spaced ? " " : ""
        return parts.map { dots ? $0 + "." : $0 }.joined(separator: dots ? sep : "")
    }

    private static func family(_ n: CitationRecord.Name) -> String { n.family ?? n.literal ?? "" }

    /// "Bezwada, D." / "D. Bezwada" / "Bezwada D" etc.
    private static func name(_ n: CitationRecord.Name, style: CitationFormat) -> String {
        guard let fam = n.family else { return n.literal ?? "" }
        switch style {
        case .nature, .hhmi: let i = initials(n.given, dots: true, spaced: true); return i.isEmpty ? fam : "\(fam), \(i)"
        case .cell: let i = initials(n.given, dots: true, spaced: false); return i.isEmpty ? fam : "\(fam), \(i)"
        case .science: let i = initials(n.given, dots: true, spaced: true); return i.isEmpty ? fam : "\(i) \(fam)"
        case .apa: let i = initials(n.given, dots: true, spaced: true); return i.isEmpty ? fam : "\(fam), \(i)"
        default: let i = initials(n.given, dots: false, spaced: false); return i.isEmpty ? fam : "\(fam) \(i)"
        }
    }

    private static func authorList(_ names: [CitationRecord.Name], style: CitationFormat) -> String {
        let all = names.map { name($0, style: style) }
        guard !all.isEmpty else { return "" }
        switch style {
        case .nature, .hhmi:   // up to five, then "et al."; "&" before the last
            if all.count > 5 { return all[0] + " et al." }
            return all.count == 1 ? all[0] : all.dropLast().joined(separator: ", ") + " & " + all.last!
        case .science:  // up to five, then "et al."
            if all.count > 5 { return all[0] + " et al." }
            return all.joined(separator: ", ")
        case .cell:     // up to ten, then "et al."; "and" before the last
            if all.count > 10 { return all.prefix(10).joined(separator: ", ") + ", et al." }
            return all.count == 1 ? all[0] : all.dropLast().joined(separator: ", ") + ", and " + all.last!
        case .apa:      // up to twenty; more: first nineteen, …, last
            if all.count > 20 { return all.prefix(19).joined(separator: ", ") + ", . . . " + all.last! }
            return all.count == 1 ? all[0] : all.dropLast().joined(separator: ", ") + ", & " + all.last!
        default:        // NLM: up to six, then "et al."
            if all.count > 6 { return all.prefix(6).joined(separator: ", ") + ", et al." }
            return all.joined(separator: ", ")
        }
    }

    private static func pages(_ p: String?, en: Bool) -> String? {
        guard let p, !p.isEmpty else { return nil }
        return en ? p.replacingOccurrences(of: "-", with: "–") : p.replacingOccurrences(of: "–", with: "-")
    }

    /// NLM shortens page ranges: 923-931 → 923-31.
    private static func nlmPages(_ p: String?) -> String? {
        guard let p = pages(p, en: false) else { return nil }
        let parts = p.split(separator: "-").map(String.init)
        guard parts.count == 2, parts[0].count == parts[1].count, Int(parts[0]) != nil, Int(parts[1]) != nil else { return p }
        let a = Array(parts[0]), b = Array(parts[1])
        var i = 0
        while i < a.count - 1, a[i] == b[i] { i += 1 }
        return parts[0] + "-" + String(b[i...])
    }

    private static func cleanTitle(_ t: String) -> String {
        var t = t.trimmingCharacters(in: .whitespacesAndNewlines)
        while let last = t.last, ".".contains(last) { t.removeLast() }
        return t
    }

    private static let months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

    // MARK: Styled reference lists

    static func styled(_ records: [CitationRecord], style: CitationFormat, size: CGFloat) -> NSAttributedString {
        let font = PlatformFont(name: "Times New Roman", size: size) ?? .systemFont(ofSize: size)
        let italic = font.adding(italic: true)
        let bold = font.adding(bold: true)
        let numbered = [.nature, .hhmi, .science, .nlm].contains(style)
        // Author–year styles are listed alphabetically; numbered ones in the order given.
        let list = numbered ? records : records.sorted {
            ($0.firstFamily.lowercased(), $0.year ?? 0, $0.title) < ($1.firstFamily.lowercased(), $1.year ?? 0, $1.title)
        }
        let out = NSMutableAttributedString()
        for (i, r) in list.enumerated() {
            let entry = NSMutableAttributedString()
            func plain(_ s: String) { entry.append(NSAttributedString(string: s, attributes: [.font: font])) }
            func ital(_ s: String) { entry.append(NSAttributedString(string: s, attributes: [.font: italic])) }
            func strong(_ s: String) { entry.append(NSAttributedString(string: s, attributes: [.font: bold])) }
            let authors = authorList(r.author, style: style)
            /// The author list ending in a full stop (initials and "et al." already have one).
            let authorsDot = authors.hasSuffix(".") ? authors : authors + "."
            let title = cleanTitle(r.title)
            let year = r.year.map(String.init) ?? "n.d."
            let doiURL = r.DOI.map { "https://doi.org/\($0)" }
            if numbered { plain("\(i + 1). ") }
            switch style {
            case .nature:
                // Bezwada, D. et al. Title. Nature 633, 923–931 (2024).
                if !authors.isEmpty { plain(authorsDot + " ") }
                plain(title + ". ")
                ital(r.journal)
                if let v = r.volume {
                    plain(" "); strong(v)
                    if let p = pages(r.page, en: true) { plain(", " + p) }
                } else if let doiURL { plain(" " + doiURL) }
                plain(" (\(year)).")
            case .hhmi:
                // Nature style without the journal, volume, pages or DOI:
                // Bezwada, D. et al. Title. (2024).
                if !authors.isEmpty { plain(authorsDot + " ") }
                plain(title + ". (\(year)).")
            case .science:
                // D. Bezwada et al., Title. Nature 633, 923–931 (2024).
                if !authors.isEmpty { plain(authors + ", ") }
                plain(title + ". ")
                ital(r.journal)
                if let v = r.volume {
                    plain(" "); strong(v)
                    if let p = pages(r.page, en: true) { plain(", " + p) }
                }
                plain(" (\(year)).")
                if r.volume == nil, let doiURL { plain(" " + doiURL) }
            case .cell:
                // Bezwada, D., Perelli, L., and Lesner, N.P. (2024). Title. Nature 633, 923–931. https://doi.org/…
                if !authors.isEmpty { plain(authors + " ") }
                plain("(\(year)). " + title + ". ")
                ital(r.journal)
                if let v = r.volume { plain(" "); ital(v) }
                if let p = pages(r.page, en: true) { plain(", " + p) }
                plain(".")
                if let doiURL { plain(" " + doiURL + ".") }
            case .apa:
                // Bezwada, D., Perelli, L., & DeBerardinis, R. J. (2024). Title. Nature, 633(8031), 923–931. https://doi.org/…
                if !authors.isEmpty { plain(authors + " ") }
                plain("(\(year)). " + title + ". ")
                if !r.journal.isEmpty {
                    ital(r.journal)
                    if let v = r.volume { plain(", "); ital(v); if let iss = r.issue { plain("(\(iss))") } }
                    if let p = pages(r.page, en: true) { plain(", " + p) }
                    plain(".")
                }
                if let doiURL { plain(" " + doiURL) }
            default:
                // NLM: Bezwada D, Perelli L, et al. Title. Nature. 2024 Sep;633(8031):923-31. doi: 10…. PMID: 39….
                if !authors.isEmpty { plain(authorsDot + " ") }
                plain(title + ". ")
                let journal = (r.containerTitleShort ?? r.journal).replacingOccurrences(of: ".", with: "")
                if !journal.isEmpty { plain(journal + ". ") }
                var date = year
                if let m = r.month, (1...12).contains(m) { date += " " + months[m - 1] }
                if let d = r.day, r.volume == nil { date += " \(d)" }
                plain(date)
                if let v = r.volume {
                    plain(";" + v)
                    if let iss = r.issue { plain("(\(iss))") }
                    if let p = nlmPages(r.page) { plain(":" + p) }
                }
                plain(".")
                if let doi = r.DOI { plain(" doi: \(doi).") }
                if let pmid = r.PMID { plain(" PMID: \(pmid).") }
                if let pmc = r.PMCID { plain(" PMCID: \(pmc).") }
            }
            let para = NSMutableParagraphStyle()
            para.paragraphSpacing = size * 0.6
            if !numbered { para.headIndent = size * 2 }   // hanging indent for author–year lists
            entry.append(NSAttributedString(string: "\n", attributes: [.font: font]))
            entry.addAttribute(.paragraphStyle, value: para, range: NSRange(location: 0, length: entry.length))
            out.append(entry)
        }
        return out
    }

    // MARK: RIS

    static func ris(_ records: [CitationRecord]) -> String {
        var out = ""
        for r in records {
            var lines: [(String, String)] = []
            let ty: String
            switch r.type {
            case "report": ty = "RPRT"
            case "thesis": ty = "THES"
            case "chapter": ty = "CHAP"
            case "dataset": ty = "DATA"
            case "book": ty = "BOOK"
            default: ty = "JOUR"
            }
            lines.append(("TY", ty))
            for a in r.author {
                if let f = a.family { lines.append(("AU", a.given.map { "\(f), \($0)" } ?? f)) }
                else if let l = a.literal { lines.append(("AU", l)) }
            }
            lines.append(("TI", cleanTitle(r.title)))
            if let j = r.containerTitle { lines.append(("T2", j)); lines.append(("JO", j)) }
            if let s = r.containerTitleShort { lines.append(("J2", s)) }
            if let y = r.year {
                lines.append(("PY", String(y)))
                let m = r.month.map { String(format: "%02d", $0) } ?? "", d = r.day.map { String(format: "%02d", $0) } ?? ""
                lines.append(("DA", "\(y)/\(m)/\(d)/"))
            }
            if let v = r.volume { lines.append(("VL", v)) }
            if let i = r.issue { lines.append(("IS", i)) }
            if let p = pages(r.page, en: false) {
                let parts = p.split(separator: "-", maxSplits: 1).map(String.init)
                lines.append(("SP", parts[0]))
                if parts.count > 1 { lines.append(("EP", parts[1])) }
            }
            if let pub = r.publisher { lines.append((ty == "THES" || ty == "RPRT" ? "PB" : "PB", pub)) }
            if let doi = r.DOI { lines.append(("DO", doi)) }
            if let url = r.URL { lines.append(("UR", url)) }
            if let pmid = r.PMID { lines.append(("AN", pmid)); lines.append(("N1", "PMID: \(pmid)")) }
            if let pmc = r.PMCID { lines.append(("N1", "PMCID: \(pmc)")) }
            if let ab = r.abstract { lines.append(("AB", ab.replacingOccurrences(of: "\n", with: " "))) }
            lines.append(("ER", ""))
            out += lines.map { "\($0.0)  - \($0.1)" }.joined(separator: "\r\n") + "\r\n\r\n"
        }
        return out
    }

    // MARK: BibTeX

    private static func bibEscape(_ s: String) -> String {
        var t = s
        for (a, b) in [("\\", "\\textbackslash{}"), ("{", "\\{"), ("}", "\\}"), ("&", "\\&"), ("%", "\\%"), ("$", "\\$"), ("#", "\\#"), ("_", "\\_")] {
            t = t.replacingOccurrences(of: a, with: b)
        }
        return t
    }

    static func bibtex(_ records: [CitationRecord]) -> String {
        var used: [String: Int] = [:]
        var out = ""
        let monthNames = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
        for r in records {
            // Key: surname + year + first word of the title, e.g. bezwada2024mitochondrial (a, b… if taken).
            let fam = r.firstFamily.folding(options: [.diacriticInsensitive], locale: nil).lowercased().filter { $0.isLetter }
            let word = cleanTitle(r.title).split(separator: " ").map { $0.lowercased().filter(\.isLetter) }
                .first { $0.count > 3 && !["with", "from", "that", "this", "into"].contains($0) } ?? "paper"
            var key = (fam.isEmpty ? "anon" : fam) + (r.year.map(String.init) ?? "") + word
            if let n = used[key] {
                used[key] = n + 1
                key += String(UnicodeScalar(UInt8(97 + min(n, 25))))
            } else { used[key] = 1 }

            let type: String
            switch r.type {
            case "report": type = "techreport"
            case "thesis": type = "phdthesis"
            case "chapter": type = "incollection"
            case "dataset", "article": type = r.containerTitle == nil ? "misc" : "article"
            default: type = "article"
            }
            var f: [(String, String)] = []
            let authors = r.author.compactMap { a -> String? in
                if let fam = a.family { return a.given.map { "\(bibEscape(fam)), \(bibEscape($0))" } ?? bibEscape(fam) }
                return a.literal.map { "{\(bibEscape($0))}" }
            }
            if !authors.isEmpty { f.append(("author", authors.joined(separator: " and "))) }
            f.append(("title", "{\(bibEscape(cleanTitle(r.title)))}"))
            if let j = r.containerTitle {
                f.append((type == "incollection" ? "booktitle" : "journal", bibEscape(j)))
            }
            if type == "techreport", let p = r.publisher { f.append(("institution", bibEscape(p))) }
            if type == "phdthesis", let p = r.publisher { f.append(("school", bibEscape(p))) }
            if let y = r.year { f.append(("year", String(y))) }
            if let m = r.month, (1...12).contains(m) { f.append(("month", monthNames[m - 1])) }
            if let v = r.volume { f.append(("volume", bibEscape(v))) }
            if let i = r.issue { f.append(("number", bibEscape(i))) }
            if let p = pages(r.page, en: false) { f.append(("pages", p.replacingOccurrences(of: "-", with: "--"))) }
            if let doi = r.DOI { f.append(("doi", doi)) }
            if let url = r.URL { f.append(("url", url)) }
            if let pmid = r.PMID { f.append(("pmid", pmid)) }
            if let pmc = r.PMCID { f.append(("pmcid", pmc)) }
            if let ab = r.abstract { f.append(("abstract", bibEscape(ab.replacingOccurrences(of: "\n", with: " ")))) }
            out += "@\(type){\(key),\n" + f.map { "  \($0.0) = {\($0.1)}" }.joined(separator: ",\n") + "\n}\n\n"
        }
        return out
    }

    // MARK: CSL-JSON

    static func csl(_ records: [CitationRecord]) -> String {
        let enc = JSONEncoder(); enc.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]; enc.dateEncodingStrategy = .iso8601
        let clean = records.map { r -> CitationRecord in var r = r; r.checked = nil; return r }
        return (try? enc.encode(clean)).flatMap { String(data: $0, encoding: .utf8) } ?? "[]"
    }
}
