import Foundation

/// Imports: arXiv search through arXiv's public API (export.arxiv.org, Atom feed). One request per
/// search, as arXiv asks of API users; nothing is downloaded until you open a paper.
struct ArXivClient {
    private static let endpoint = URL(string: "https://export.arxiv.org/api/query")!

    /// Title words, author and/or arXiv ids (typed in the DOI field as "2401.12345", "arXiv:2401.12345",
    /// an arxiv.org link, or the DOI "10.48550/arXiv.2401.12345"). Skipped when a journal other than arXiv
    /// is asked for, and when the only thing typed is a non-arXiv DOI (arXiv can't search by DOI).
    func search(title: String, author: String, journal: String, doi: String) async throws -> [Paper] {
        let j = journal.trimmingCharacters(in: .whitespaces).lowercased()
        guard j.isEmpty || j.contains("arxiv") else { return [] }

        let ids = Self.arxivIDs(in: doi)
        func clean(_ s: String) -> String {
            String(s.map { $0.isLetter || $0.isNumber || $0 == "-" || $0 == " " ? $0 : " " })
                .split(separator: " ").joined(separator: " ")
        }
        var parts: [String] = []
        // arXiv's index drops common words, and an AND with one of them matches nothing, so leave them out.
        let words = clean(title).split(separator: " ").map(String.init)
            .filter { $0.count > 1 && !Self.stopwords.contains($0.lowercased()) }
        parts += words.map { "ti:\($0)" }
        let name = clean(author)
        if !name.isEmpty {
            // "Jared Rutter" → au:"Jared Rutter"; a single word → au:Rutter.
            parts.append(name.contains(" ") ? "au:\"\(name)\"" : "au:\(name)")
        }
        guard !parts.isEmpty || !ids.isEmpty else { return [] }

        var items = [URLQueryItem(name: "start", value: "0"), URLQueryItem(name: "max_results", value: "50")]
        if !parts.isEmpty { items.append(URLQueryItem(name: "search_query", value: parts.joined(separator: " AND "))) }
        if !ids.isEmpty { items.append(URLQueryItem(name: "id_list", value: ids.joined(separator: ","))) }
        if ids.isEmpty {
            items.append(URLQueryItem(name: "sortBy", value: words.isEmpty ? "submittedDate" : "relevance"))
            items.append(URLQueryItem(name: "sortOrder", value: "descending"))
        }
        var c = URLComponents(url: Self.endpoint, resolvingAgainstBaseURL: false)!
        c.queryItems = items

        var req = URLRequest(url: c.url!, timeoutInterval: 30)
        req.setValue("WeeklyPapers/1.0 (macOS)", forHTTPHeaderField: "User-Agent")
        let (data, response) = try await URLSession.shared.data(for: req)
        if let http = response as? HTTPURLResponse, http.statusCode != 200 {
            throw NSError(domain: "arXiv", code: http.statusCode,
                          userInfo: [NSLocalizedDescriptionKey: "arXiv answered with error \(http.statusCode)."])
        }
        let entries = ArXivFeedParser.parse(data)
        var seen = Set<String>()
        return entries.compactMap(Self.paper(from:)).filter { seen.insert($0.id).inserted }
    }

    /// Weekly ▸ arXiv: preprints submitted in a date window whose title or abstract has one of a topic's
    /// keywords. arXiv's search takes a trailing * ("mitochondri*") the same way the app's matching does.
    /// One request per topic; the caller waits between requests, as arXiv asks.
    func searchTopic(keywords: [String], window: DateWindow) async throws -> [Paper] {
        guard let data = try await topicFeed(keywords: keywords, window: window, max: 200) else { return [] }
        var seen = Set<String>()
        return ArXivFeedParser.parse(data).compactMap(Self.paper(from:)).filter { seen.insert($0.id).inserted }
    }

    private func topicFeed(keywords: [String], window: DateWindow, max: Int) async throws -> Data? {
        let terms = keywords.compactMap { k -> String? in
            let t = k.replacingOccurrences(of: "\"", with: "").replacingOccurrences(of: "(", with: " ")
                .replacingOccurrences(of: ")", with: " ").trimmingCharacters(in: .whitespaces)
            guard !t.isEmpty else { return nil }
            // Quote anything that isn't one plain word: unquoted, "protein-protein" is searched as just "protein".
            let q = t.rangeOfCharacter(from: PubMedClient.plainWord.inverted) != nil ? "\"\(t)\"" : t
            return "ti:\(q) OR abs:\(q)"
        }
        guard !terms.isEmpty else { return nil }
        let (from, to) = window.strings("yyyyMMdd")
        var c = URLComponents(url: Self.endpoint, resolvingAgainstBaseURL: false)!
        c.queryItems = [
            URLQueryItem(name: "search_query", value: "(\(terms.joined(separator: " OR "))) AND submittedDate:[\(from)0000 TO \(to)2359]"),
            URLQueryItem(name: "start", value: "0"),
            URLQueryItem(name: "max_results", value: String(max)),
            URLQueryItem(name: "sortBy", value: "submittedDate"),
            URLQueryItem(name: "sortOrder", value: "descending"),
        ]
        var req = URLRequest(url: c.url!, timeoutInterval: 30)
        req.setValue("WeeklyPapers/1.0 (macOS)", forHTTPHeaderField: "User-Agent")
        let (data, response) = try await URLSession.shared.data(for: req)
        if let http = response as? HTTPURLResponse, http.statusCode != 200 {
            throw NSError(domain: "arXiv", code: http.statusCode,
                          userInfo: [NSLocalizedDescriptionKey: "arXiv answered with error \(http.statusCode)."])
        }
        return data
    }

    private static let stopwords: Set<String> = [
        "a", "an", "and", "are", "as", "at", "be", "but", "by", "for", "if", "in", "into", "is", "it", "no", "not",
        "of", "on", "or", "such", "that", "the", "their", "then", "there", "these", "they", "this", "to", "was",
        "will", "with", "all", "you", "we", "our", "can", "do", "does", "from", "via", "using", "its", "how", "what",
    ]

    /// arXiv ids in a field: new style ("2401.12345", optional version) and old style ("hep-th/0601001").
    static func arxivIDs(in text: String) -> [String] {
        let pattern = #"(?i)(?:arxiv[:./]\s*|arxiv\.org/(?:abs|pdf)/)?(\d{4}\.\d{4,5}(?:v\d+)?|[a-z\-]+(?:\.[a-z]{2})?/\d{7}(?:v\d+)?)"#
        guard let re = try? NSRegularExpression(pattern: pattern) else { return [] }
        let ns = text as NSString
        var out: [String] = []
        for m in re.matches(in: text, range: NSRange(location: 0, length: ns.length)) {
            let id = ns.substring(with: m.range(at: 1))
            // A plain "2401.12345" inside a normal DOI (e.g. 10.1038/...) isn't an arXiv id.
            let whole = ns.substring(with: m.range)
            let before = m.range.location > 0 ? ns.substring(with: NSRange(location: max(0, m.range.location - 8), length: min(8, m.range.location))) : ""
            if whole == id, before.contains("10."), !before.lowercased().contains("arxiv") { continue }
            if !out.contains(id) { out.append(id) }
        }
        return out
    }

    private static func paper(from e: ArXivFeedParser.Entry) -> Paper? {
        // "http://arxiv.org/abs/2401.12345v2" → "2401.12345" (version dropped so later versions match).
        guard let range = e.idURL.range(of: "/abs/") else { return nil }
        var id = String(e.idURL[range.upperBound...])
        if let v = id.range(of: #"v\d+$"#, options: .regularExpression) { id.removeSubrange(v) }
        let title = e.title.split(whereSeparator: \.isWhitespace).joined(separator: " ")
        guard !title.isEmpty else { return nil }
        let surname = e.authors.first?.split(separator: " ").last.map(String.init)
        return Paper(
            id: "arxiv-" + id.replacingOccurrences(of: "/", with: "_"),
            journal: .arxiv,
            title: title,
            authors: e.authors,
            firstAuthorFamily: surname,
            date: String(e.published.prefix(10)),
            isOpenAccess: false,   // free to read, but arXiv's default licence doesn't allow passing the PDF on
            pages: nil,
            crossrefAbstract: e.summary.split(whereSeparator: \.isWhitespace).joined(separator: " "),
            feedType: e.primaryCategory.map { "Preprint · \($0)" } ?? "Preprint",
            feedSummary: e.journalRef.map { "Published as: \($0)" },
            pii: nil,
            journalName: nil,
            storedDOI: "10.48550/arXiv.\(id)"
        )
    }
}

/// Reads arXiv's Atom feed.
final class ArXivFeedParser: NSObject, XMLParserDelegate {
    struct Entry {
        var idURL = "", title = "", summary = "", published = ""
        var authors: [String] = []
        var journalRef: String?
        var primaryCategory: String?
    }

    private var entries: [Entry] = []
    private var current: Entry?
    private var text = ""
    private var inAuthor = false

    static func parse(_ data: Data) -> [Entry] {
        let delegate = ArXivFeedParser()
        let parser = XMLParser(data: data)
        parser.shouldProcessNamespaces = true
        parser.delegate = delegate
        parser.parse()
        return delegate.entries
    }

    func parser(_ parser: XMLParser, didStartElement name: String, namespaceURI: String?, qualifiedName: String?, attributes: [String: String] = [:]) {
        text = ""
        switch name {
        case "entry": current = Entry()
        case "author": inAuthor = true
        case "primary_category": current?.primaryCategory = attributes["term"]
        default: break
        }
    }

    func parser(_ parser: XMLParser, foundCharacters string: String) { text += string }

    func parser(_ parser: XMLParser, didEndElement name: String, namespaceURI: String?, qualifiedName: String?) {
        let value = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard current != nil else { return }
        switch name {
        case "entry": if let current { entries.append(current) }; current = nil
        case "id" where !inAuthor: if current?.idURL.isEmpty == true { current?.idURL = value }
        case "title": current?.title = value
        case "summary": current?.summary = value
        case "published": current?.published = value
        case "name" where inAuthor: current?.authors.append(value)
        case "author": inAuthor = false
        case "journal_ref": current?.journalRef = value.isEmpty ? nil : value
        default: break
        }
        text = ""
    }
}
