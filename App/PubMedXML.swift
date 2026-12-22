import Foundation

/// Single-paper lookups straight from PubMed (efetch XML, ~0.2 s). Europe PMC carries the same records
/// but its search can take 5–20 s, which made adding one paper (browser button, PDF import) slow. The
/// result matches what `PubMedClient.paper(from:)` builds from Europe PMC, except the open-access flag,
/// which PubMed doesn't have (false here; `refreshFromEuropePMC` fills it in later).
extension PubMedClient {
    func record(pmid: String) async throws -> Paper? {
        var c = URLComponents(string: "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi")!
        c.queryItems = [URLQueryItem(name: "db", value: "pubmed"), URLQueryItem(name: "id", value: pmid),
                        URLQueryItem(name: "retmode", value: "xml"), URLQueryItem(name: "tool", value: "WeeklyPapers")]
        let (data, http) = try await send(URLRequest(url: c.url!), source: "PubMed", limiter: .ncbi)
        if http.statusCode != 200 { throw SourceError.badResponse("PubMed", http.statusCode) }
        return PubMedRecordParser.parse(data).first
    }
}

final class PubMedRecordParser: NSObject, XMLParserDelegate {
    private struct Author { var last = "", fore = "", initials = "", collective = "", orcid: String? }
    private struct Record {
        var pmid = "", title = "", abstract: [String] = [], authors: [Author] = [], types: [String] = []
        var doi: String?, pmcid: String?, journalTA: String?, journalISO: String?
        var articleDate: [String] = [], pubDate: [String] = [], medlineDate: String?
    }

    private var records: [Record] = []
    private var current: Record?
    private var author: Author?
    private var path: [String] = []
    private var attrs: [String: String] = [:]
    private var text = ""
    /// The title or abstract paragraph being read. Tags inside it (<i>, <sub>, …) are formatting, so its
    /// text carries on through them.
    private var prose: String?

    static func parse(_ data: Data) -> [Paper] {
        let p = PubMedRecordParser()
        let parser = XMLParser(data: data)
        parser.delegate = p
        parser.parse()
        return p.records.compactMap(p.paper(from:))
    }

    func parser(_ parser: XMLParser, didStartElement name: String, namespaceURI: String?, qualifiedName: String?, attributes: [String: String] = [:]) {
        path.append(name)
        if prose != nil { return }
        attrs = attributes
        text = ""
        if name == "PubmedArticle" { current = Record() }
        if name == "Author", path.contains("AuthorList") { author = Author() }
        if name == "ArticleTitle" || name == "AbstractText" { prose = name }
        if name == "AbstractText", let label = attributes["Label"], !label.isEmpty { text = label.capitalized + ": " }
    }

    func parser(_ parser: XMLParser, foundCharacters string: String) { text += string }

    func parser(_ parser: XMLParser, didEndElement name: String, namespaceURI: String?, qualifiedName: String?) {
        defer { path.removeLast() }
        if prose == name { prose = nil } else if prose != nil { return }
        let value = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let parent = path.dropLast().last ?? ""
        guard current != nil else { return }
        switch name {
        case "PMID" where parent == "MedlineCitation": current!.pmid = value
        case "ArticleTitle": current!.title = value
        case "AbstractText": if !value.isEmpty { current!.abstract.append(value) }
        case "LastName": author?.last = value
        case "ForeName": author?.fore = value
        case "Initials": author?.initials = value
        case "CollectiveName": author?.collective = value
        case "Identifier" where author != nil:
            if attrs["Source"] == "ORCID" {
                author?.orcid = value.replacingOccurrences(of: "https://orcid.org/", with: "").replacingOccurrences(of: "http://orcid.org/", with: "")
            }
        case "Author": if let a = author { current!.authors.append(a); author = nil }
        case "PublicationType": current!.types.append(value)
        case "MedlineTA": current!.journalTA = value
        case "ISOAbbreviation": current!.journalISO = value
        case "ELocationID" where attrs["EIdType"] == "doi": current!.doi = current!.doi ?? value.lowercased()
        // The paper's own ids sit in PubmedData/ArticleIdList; the reference list has ArticleIdLists too.
        case "ArticleId" where parent == "ArticleIdList" && path.dropLast(2).last == "PubmedData":
            if attrs["IdType"] == "doi" { current!.doi = current!.doi ?? value.lowercased() }
            if attrs["IdType"] == "pmc" { current!.pmcid = value }
        case "Year", "Month", "Day":
            if parent == "ArticleDate" { current!.articleDate.append(value) }
            if parent == "PubDate" { current!.pubDate.append(value) }
        case "MedlineDate" where parent == "PubDate": current!.medlineDate = value
        case "PubmedArticle": records.append(current!); current = nil
        default: break
        }
        attrs = [:]
        text = ""
    }

    private func paper(from r: Record) -> Paper? {
        guard !r.pmid.isEmpty, !r.title.isEmpty else { return nil }
        if r.types.contains(where: { $0.lowercased().contains("erratum") || $0.lowercased().contains("retraction") }) { return nil }
        let title = HTML.text(r.title).replacingOccurrences(of: "\\.$", with: "", options: .regularExpression)
        let abstract = r.abstract.joined(separator: "\n\n")
        return Paper(
            id: "pmid-\(r.pmid)",
            journal: .pubmed,
            title: title,
            authors: r.authors.map { a in a.collective.isEmpty ? [a.fore, a.last].filter { !$0.isEmpty }.joined(separator: " ") : a.collective },
            firstAuthorFamily: r.authors.first.map { $0.last.isEmpty ? $0.collective : $0.last },
            authorDetails: r.authors.map { a in
                AuthorName(given: a.fore, family: a.last.isEmpty ? a.collective : a.last,
                           initials: a.initials.isEmpty ? nil : a.initials, orcid: a.orcid)
            },
            date: Self.isoDate(r.articleDate) ?? Self.isoDate(r.pubDate) ?? r.medlineDate.flatMap { String($0.prefix(4)) } ?? "",
            isOpenAccess: false,
            pages: nil,
            crossrefAbstract: abstract.isEmpty ? nil : HTML.text(abstract),
            feedType: r.types.joined(separator: "|"),
            feedSummary: nil,
            pii: nil,
            journalName: r.journalTA ?? r.journalISO,
            storedDOI: r.doi,
            pmcid: r.pmcid)
    }

    /// ["2022", "Jul", "30"] or ["2022", "07"] → "2022-07-30" / "2022-07".
    private static func isoDate(_ parts: [String]) -> String? {
        guard let year = parts.first, year.count == 4 else { return nil }
        var out = year
        if parts.count > 1 {
            let months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
            let m = parts[1].lowercased()
            let num = Int(m) ?? months.firstIndex(of: String(m.prefix(3))).map { $0 + 1 }
            guard let num else { return out }
            out += String(format: "-%02d", num)
            if parts.count > 2, let d = Int(parts[2]) { out += String(format: "-%02d", d) }
        }
        return out
    }
}
