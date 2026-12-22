import Foundation

enum SourceError: LocalizedError {
    case badResponse(String, Int)
    case noIssue
    case badKey
    case rateLimited
    case notPDF

    var errorDescription: String? {
        switch self {
        case .badResponse(let source, let code): "\(source) returned HTTP \(code)."
        case .noIssue: "Crossref doesn't list a current issue yet. Try again later."
        case .badKey: "Springer Nature rejected the API key. Check it in Settings → Data."
        case .rateLimited: "Springer Nature's daily limit for this key was reached. Abstracts will load later."
        case .notPDF: "This paper needs a library sign-in."
        }
    }
}

private let userAgent = "WeeklyPapers/1.0 (macOS)"

/// Spaces out requests to one service. PubMed (NCBI) allows 3 requests a second without a key and
/// answers bursts with errors such as 429 or 502; every PubMed request goes through `ncbi`.
actor RateLimiter {
    private var nextSlot = Date.distantPast
    private let gap: TimeInterval
    init(gap: TimeInterval) { self.gap = gap }

    func wait() async {
        let now = Date.now
        let slot = max(now, nextSlot)
        nextSlot = slot.addingTimeInterval(gap)
        let delay = slot.timeIntervalSince(now)
        if delay > 0 { try? await Task.sleep(for: .seconds(delay)) }
    }

    static let ncbi = RateLimiter(gap: 0.4)
}

/// Sends a request, retrying temporary server errors (500/502/503/504, and 429 "slow down" unless
/// it's a quota) up to 3 times with growing pauses: 1 s, 2 s, 4 s.
func send(_ request: URLRequest, source: String, limiter: RateLimiter? = nil, retry429: Bool = true) async throws -> (Data, HTTPURLResponse) {
    var req = request
    if req.value(forHTTPHeaderField: "User-Agent") == nil { req.setValue(userAgent, forHTTPHeaderField: "User-Agent") }
    var attempt = 0
    while true {
        await limiter?.wait()
        let data: Data, resp: URLResponse
        do {
            (data, resp) = try await URLSession.shared.data(for: req)
        } catch let error as URLError where [.timedOut, .networkConnectionLost].contains(error.code) && attempt < 2 {
            // A slow or dropped answer (Europe PMC can take 20+ seconds): try again shortly.
            attempt += 1
            try await Task.sleep(for: .seconds(2))
            continue
        }
        guard let http = resp as? HTTPURLResponse else { throw SourceError.badResponse(source, 0) }
        let temporary = [500, 502, 503, 504].contains(http.statusCode) || (retry429 && http.statusCode == 429)
        if temporary && attempt < 3 {
            try await Task.sleep(for: .seconds(pow(2, Double(attempt))))
            attempt += 1
            continue
        }
        return (data, http)
    }
}

/// Like `getData`, but a 404 gives nil when `allowMissing` (e.g. no OpenAlex profile for an ORCID iD).
private func getData(_ url: URL, source: String, allowMissing: Bool, limiter: RateLimiter? = nil) async throws -> Data? {
    var req = URLRequest(url: url)
    req.setValue(userAgent, forHTTPHeaderField: "User-Agent")
    let (data, http) = try await send(req, source: source, limiter: limiter)
    if allowMissing && http.statusCode == 404 { return nil }
    if http.statusCode != 200 { throw SourceError.badResponse(source, http.statusCode) }
    return data
}

private func getData(_ url: URL, source: String, session: URLSession = .shared) async throws -> Data {
    var req = URLRequest(url: url)
    req.setValue(userAgent, forHTTPHeaderField: "User-Agent")
    // Springer's 429 means the daily quota is used up, so don't retry that one.
    let (data, http) = try await send(req, source: source, retry429: source != "Springer Nature")
    if http.statusCode != 200 {
        if source == "Springer Nature" {
            if http.statusCode == 401 || http.statusCode == 403 { throw SourceError.badKey }
            if http.statusCode == 429 { throw SourceError.rateLimited }
        }
        throw SourceError.badResponse(source, http.statusCode)
    }
    return data
}

// MARK: - Crossref (issue contents; free, no key)

/// Finds the latest printed issue of a journal from Crossref's open metadata, then labels each item
/// with the journal's own type from its table-of-contents RSS feed (Science, Cell).
struct CrossrefClient {
    let journal: JournalID

    func fetchCurrentIssue(today: Date = .now) async throws -> Issue {
        let day = DateFormatter(); day.locale = Locale(identifier: "en_US_POSIX"); day.dateFormat = "yyyy-MM-dd"
        // Monthly journals often list only the month ("2026-11" counts as 1 November), so look further back.
        let from = day.string(from: today.addingTimeInterval(-(journal.isWeekly ? 35 : 100) * 86400))
        // Issues carry the date they go on sale (Nature: Thursday), but the scheduled checks run the day
        // before (Wednesday), when the issue is already in Crossref. Look 2 days ahead so those checks
        // find it; next week's issue is 7 days later, so it never shows up early.
        let until = day.string(from: today.addingTimeInterval(2 * 86400))

        func items(by kind: String) async throws -> [CrossrefResponse.Item] {
            var c = URLComponents(string: "https://api.crossref.org/journals/\(journal.issn)/works")!
            c.queryItems = [
                URLQueryItem(name: "filter", value: "from-\(kind)-pub-date:\(from),until-\(kind)-pub-date:\(until)"),
                URLQueryItem(name: "rows", value: "1000"),
                URLQueryItem(name: "select", value: "DOI,title,volume,issue,author,license,published-print,published-online,page,abstract,alternative-id"),
            ]
            let data = try await getData(c.url!, source: "Crossref")
            return try JSONDecoder().decode(CrossrefResponse.self, from: data).message.items
        }
        // By print date first. Online-only journals and some publishers (APS) have no print dates:
        // then the latest issue among papers published online.
        var issue: Issue
        do {
            issue = try Self.makeIssue(from: try await items(by: "print"), journal: journal)
        } catch SourceError.noIssue where !JournalID.flagship.contains(journal) {
            issue = try Self.makeIssue(from: try await items(by: "online"), journal: journal)
        }

        // The journal's own labels (types, short summaries, PDF ids), when it publishes a TOC feed.
        if let feedURL = journal.tocFeed, let feed = try? await TOCFeed.fetch(feedURL) {
            issue.papers = issue.papers.compactMap { p in
                var p = p
                if let item = feed[p.doi.lowercased()] {
                    p.feedType = item.type
                    p.feedSummary = item.summary
                    p.pii = item.pii ?? p.pii          // the feed's "S0092-8674(26)01199-2" form works for PDF links
                    if p.date.isEmpty, let d = item.date { p.date = d }
                }
                // Corrections that keep the original title are only recognisable from the feed label.
                if let t = p.feedType?.lowercased(), t.contains("correction") || t.contains("erratum") || t.contains("retraction") {
                    return nil
                }
                return p
            }
            // The issue's own page on the journal site (Cell: "S0092-8674(25)X0025-8").
            if journal == .cell {
                let issueID = issue.papers.lazy.compactMap { feed[$0.doi.lowercased()]?.issueID }.first
                let encoded = issueID?.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "-")))
                issue.tocPageURL = URL(string: encoded.map { "https://www.cell.com/cell/issue?pii=\($0)" } ?? "https://www.cell.com/cell/current")
            }
            // Cell's Crossref print date has no day; use the feed's latest publication date instead.
            if issue.dateText.isEmpty {
                let dates = issue.papers.compactMap { feed[$0.doi.lowercased()]?.date }
                issue.dateText = dates.max().flatMap(CrossrefResponse.DateParts.longDate(fromISO:)) ?? ""
            }
        }
        return issue
    }

    static func makeIssue(from items: [CrossrefResponse.Item], journal: JournalID) throws -> Issue {
        // Latest issue among the items: by volume, then issue number. Issue numbers start again each
        // year (or volume) in many journals, so in January issue 1 must beat last year's issue 52.
        func key(_ i: CrossrefResponse.Item) -> [Int]? {
            guard let n = Int(i.issue ?? "") else { return nil }
            return [Int(i.volume ?? "") ?? -1, n]
        }
        guard let latest = items.compactMap(key).max(by: { $0.lexicographicallyPrecedes($1) }) else { throw SourceError.noIssue }
        let inIssue = items.filter { key($0) == latest }

        let papers: [Paper] = inIssue.compactMap { item in
            let title = HTML.text(item.title?.first ?? "")
            guard !title.isEmpty, !isCorrection(title) else { return nil }
            let doi = item.DOI.lowercased()
            let id = doi.hasPrefix(journal.doiPrefix) ? String(doi.dropFirst(journal.doiPrefix.count)) : doi
            let abstract = item.abstract.map { HTML.text($0).replacingOccurrences(of: "^Abstract ", with: "", options: .regularExpression) }
            return Paper(
                id: id,
                journal: journal,
                title: title,
                authors: (item.author ?? []).map { a in
                    a.name ?? [a.given, a.family].compactMap { $0 }.joined(separator: " ")
                },
                firstAuthorFamily: item.author?.first.flatMap { $0.family ?? $0.name },
                authorDetails: (item.author ?? []).map { a in
                    AuthorName(given: a.given ?? "", family: a.family ?? a.name ?? "",
                               orcid: a.ORCID.map { $0.replacingOccurrences(of: "https://orcid.org/", with: "").replacingOccurrences(of: "http://orcid.org/", with: "") })
                },
                date: item.publishedOnline?.isoDate ?? item.publishedPrint?.isoDate ?? "",
                isOpenAccess: (item.license ?? []).contains { $0.URL.contains("creativecommons.org") },
                pages: item.page,
                crossrefAbstract: (abstract?.isEmpty ?? true) ? nil : abstract,
                pii: (item.alternativeID ?? []).first { $0.hasPrefix("S") && $0.count >= 17 })
        }
        .sorted { $0.date > $1.date }

        // Issue date: the print date when it has a day; otherwise (Cell lists only the month)
        // the latest online date in the issue.
        let printed = inIssue.lazy.compactMap { $0.publishedPrint?.longDate }.first
        let latestOnline = papers.map(\.date).filter { !$0.isEmpty }.max().flatMap(CrossrefResponse.DateParts.longDate(fromISO:))
        return Issue(journal: journal,
                     volume: inIssue.first { $0.volume != nil }?.volume ?? "",
                     number: String(latest[1]),
                     dateText: printed ?? latestOnline ?? "",
                     papers: papers)
    }

    static func isCorrection(_ title: String) -> Bool {
        title.range(of: #"^(Author|Publisher)?\s*Correction|^Retraction|^Editorial Expression of Concern|^Addendum|^Erratum"#,
                    options: [.regularExpression, .caseInsensitive]) != nil
    }
}

// MARK: - Journal TOC feeds (RSS, published for feed readers)

enum TOCFeed {
    struct Item { var type: String?; var summary: String?; var pii: String?; var date: String?; var issueID: String? }

    /// Items keyed by lowercased DOI.
    static func fetch(_ url: URL) async throws -> [String: Item] {
        let xml = String(decoding: try await getData(url, source: "Journal feed"), as: UTF8.self)
        return parse(xml)
    }

    static func parse(_ xml: String) -> [String: Item] {
        var out: [String: Item] = [:]
        for m in xml.allMatches(#"(<item\b[\s\S]*?</item>)"#) {
            let item = m[0]
            func tag(_ name: String) -> String? {
                guard let v = item.allMatches("<\(name)[^>]*>([\\s\\S]*?)</\(name)>", limit: 1).first?.first else { return nil }
                let text = HTML.text(v.replacingOccurrences(of: "<![CDATA[", with: "").replacingOccurrences(of: "]]>", with: ""))
                return text.isEmpty ? nil : text
            }
            var doi = tag("prism:doi") ?? tag("dc:identifier") ?? ""
            if doi.hasPrefix("doi:") { doi.removeFirst(4) }
            guard doi.hasPrefix("10.") else { continue }
            // A description that just repeats the citation ("Science, Volume 394, …") isn't a summary.
            let description = tag("description").flatMap { $0.contains("Volume") && $0.contains("Issue") ? nil : $0 }
            let pii = item.allMatches(#"(S\d{4}-\d{4}\(\d{2}\)\d{5}-[\dX])"#, limit: 1).first?.first
            let date = (tag("prism:publicationDate") ?? tag("dc:date")).map { String($0.prefix(10)) }
            out[doi.lowercased()] = Item(type: tag("dc:type") ?? tag("prism:section"), summary: description, pii: pii,
                                         date: date?.range(of: #"^\d{4}-\d{2}-\d{2}$"#, options: .regularExpression) != nil ? date : nil,
                                         issueID: tag("prism:issueIdentifier"))
        }
        return out
    }
}

struct CrossrefResponse: Decodable {
    let message: Message
    struct Message: Decodable { let items: [Item] }

    struct Item: Decodable {
        let DOI: String
        let title: [String]?
        let volume: String?
        let issue: String?
        let author: [Author]?
        let license: [License]?
        let publishedPrint: DateParts?
        let publishedOnline: DateParts?
        let page: String?
        let abstract: String?
        let alternativeID: [String]?

        enum CodingKeys: String, CodingKey {
            case DOI, title, volume, issue, author, license, page, abstract
            case publishedPrint = "published-print"
            case publishedOnline = "published-online"
            case alternativeID = "alternative-id"
        }
    }

    struct Author: Decodable { let given: String?; let family: String?; let name: String?; let ORCID: String? }
    struct License: Decodable { let URL: String }

    struct DateParts: Decodable {
        let dateParts: [[Int]]
        enum CodingKeys: String, CodingKey { case dateParts = "date-parts" }

        private var components: DateComponents? {
            guard let p = dateParts.first, p.count == 3 else { return nil }
            return DateComponents(year: p[0], month: p[1], day: p[2])
        }
        var isoDate: String? {
            components.map { String(format: "%04d-%02d-%02d", $0.year!, $0.month!, $0.day!) }
        }
        var longDate: String? {
            guard let c = components, let d = Calendar(identifier: .gregorian).date(from: c) else { return nil }
            let f = DateFormatter(); f.locale = Locale(identifier: "en_GB"); f.dateFormat = "d MMMM yyyy"
            return f.string(from: d)
        }

        static func longDate(fromISO iso: String) -> String? {
            let f = DateFormatter(); f.locale = Locale(identifier: "en_US_POSIX"); f.dateFormat = "yyyy-MM-dd"
            guard let d = f.date(from: iso) else { return nil }
            f.locale = Locale(identifier: "en_GB"); f.dateFormat = "d MMMM yyyy"
            return f.string(from: d)
        }
    }
}

// MARK: - Springer Nature Meta API (abstracts; free key)

/// Abstracts, subjects and article types from the Springer Nature Meta API (v2).
/// The free plan allows 25 records per request and 500 requests a day; one issue needs about 3.
struct SpringerClient {
    let apiKey: String

    /// Details keyed by lowercased DOI.
    func fetchDetails(dois: [String]) async throws -> [String: ArticleDetail] {
        var result: [String: ArticleDetail] = [:]
        for start in stride(from: 0, to: dois.count, by: 25) {
            let chunk = dois[start..<min(start + 25, dois.count)]
            let query = "(" + chunk.map { "doi:\"\($0)\"" }.joined(separator: " OR ") + ")"
            var c = URLComponents(string: "https://api.springernature.com/meta/v2/json")!
            c.queryItems = [
                URLQueryItem(name: "q", value: query),
                URLQueryItem(name: "p", value: "25"),
                URLQueryItem(name: "api_key", value: apiKey),
            ]
            let data = try await getData(c.url!, source: "Springer Nature")
            result.merge(Self.parse(data)) { _, new in new }
        }
        return result
    }

    /// Checks a key with a single small request.
    func test(doi: String) async throws -> Bool {
        try await !fetchDetails(dois: [doi]).isEmpty
    }

    /// Parsed loosely: the API's record fields vary between versions and content types.
    static func parse(_ data: Data) -> [String: ArticleDetail] {
        guard let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let records = obj["records"] as? [[String: Any]] else { return [:] }
        var out: [String: ArticleDetail] = [:]
        for r in records {
            var doi = (r["doi"] as? String) ?? (r["identifier"] as? String) ?? ""
            if doi.hasPrefix("doi:") { doi.removeFirst(4) }
            guard !doi.isEmpty else { continue }

            let abstract = HTML.text(flatten(r["abstract"]).joined(separator: " "))
            var keywords = strings(r["keyword"]) + strings(r["subjects"]) + strings(r["subject"])
            if let disciplines = r["disciplines"] as? [[String: Any]] {
                keywords += disciplines.compactMap { $0["term"] as? String }
            }
            let generic: Set<String> = ["Science", "Humanities and Social Sciences", "multidisciplinary",
                                        "Science, Humanities and Social Sciences, multidisciplinary"]
            keywords = Array(NSOrderedSet(array: keywords.filter { !generic.contains($0) })) as? [String] ?? []

            let type = (strings(r["genre"]).first ?? (r["articleType"] as? String)).map(readableType)
            out[doi.lowercased()] = ArticleDetail(abstract: abstract, keywords: keywords, articleType: type)
        }
        return out
    }

    /// Springer's internal type codes as reader-facing labels ("OriginalPaper" → "Article").
    static func readableType(_ code: String) -> String {
        let known = ["OriginalPaper": "Article", "ReviewPaper": "Review", "BriefCommunication": "Brief Communication",
                     "EditorialNotes": "Editorial", "News": "News", "NewsAndViews": "News & Views"]
        if let label = known[code] { return label }
        return code.replacingOccurrences(of: "([a-z])([A-Z])", with: "$1 $2", options: .regularExpression)
    }

    private static func strings(_ value: Any?) -> [String] {
        if let s = value as? String { return [s] }
        if let a = value as? [String] { return a }
        if let a = value as? [Any] { return a.compactMap { $0 as? String } }
        return []
    }

    /// Text of an abstract that may be a string or nested {h1, p} objects; headings are dropped.
    private static func flatten(_ value: Any?) -> [String] {
        if let s = value as? String { return [s] }
        if let a = value as? [Any] { return a.flatMap { flatten($0) } }
        if let d = value as? [String: Any] {
            return d.filter { $0.key != "h1" && $0.key != "title" }.sorted { $0.key < $1.key }.flatMap { flatten($0.value) }
        }
        return []
    }
}

// MARK: - OpenAlex (types, subject areas, open abstracts; free, no key)

/// Coarse work types, subject areas and (mostly for open-access papers) abstracts from OpenAlex.
struct OpenAlexClient {
    /// Info keyed by lowercased DOI. Up to 50 DOIs per request.
    func fetchInfo(dois: [String]) async throws -> [String: OpenAlexInfo] {
        var result: [String: OpenAlexInfo] = [:]
        for start in stride(from: 0, to: dois.count, by: 50) {
            let chunk = dois[start..<min(start + 50, dois.count)]
            var c = URLComponents(string: "https://api.openalex.org/works")!
            c.queryItems = [
                URLQueryItem(name: "filter", value: "doi:" + chunk.map { "https://doi.org/\($0)" }.joined(separator: "|")),
                URLQueryItem(name: "select", value: "doi,type,topics,abstract_inverted_index"),
                URLQueryItem(name: "per_page", value: "50"),
            ]
            let data = try await getData(c.url!, source: "OpenAlex")
            guard let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let works = obj["results"] as? [[String: Any]] else { continue }
            for w in works {
                guard let doiURL = w["doi"] as? String else { continue }
                var fields: [Field] = []
                for topic in w["topics"] as? [[String: Any]] ?? [] {
                    let field = (topic["field"] as? [String: Any])?["display_name"] as? String ?? ""
                    let subfield = (topic["subfield"] as? [String: Any])?["display_name"] as? String
                    if let f = Field.from(openAlexField: field, subfield: subfield), !fields.contains(f) { fields.append(f) }
                }
                let abstract = (w["abstract_inverted_index"] as? [String: [Int]]).map(Self.abstract(fromInvertedIndex:))
                result[doiURL.replacingOccurrences(of: "https://doi.org/", with: "").lowercased()] =
                    OpenAlexInfo(type: w["type"] as? String, fields: fields, abstract: (abstract?.isEmpty ?? true) ? nil : abstract)
            }
        }
        return result
    }

    /// OpenAlex stores abstracts as word → positions; put the words back in order.
    static func abstract(fromInvertedIndex index: [String: [Int]]) -> String {
        var words: [Int: String] = [:]
        for (word, positions) in index { for p in positions { words[p] = word } }
        return words.keys.sorted().compactMap { words[$0] }.joined(separator: " ")
    }
}

// MARK: - PubMed + Europe PMC (topic papers from chosen journals; free, no key)

/// Finds this week's PubMed papers for a topic in the chosen journals. PubMed's search does the
/// matching (keywords in title/abstract, journals by their NLM abbreviation); Europe PMC, which
/// mirrors PubMed, then returns the details as JSON in one request per 50 papers.
struct PubMedClient {
    /// A topic searched in every PubMed journal keeps at most this many papers a week (the newest).
    static let allJournalsLimit = 100

    /// PMIDs of papers added to PubMed in the last `days` days for a topic's keywords in the chosen
    /// journals (nil: any journal; only the newest `PubMedClient.allJournalsLimit` are kept).
    func search(keywords: [String], journals: [String]?, days: Int = 7, window: DateWindow? = nil) async throws -> [String] {
        guard let term = Self.topicTerm(keywords: keywords, journals: journals) else { return [] }
        return try await search(term: term, days: days, max: journals == nil ? Self.allJournalsLimit : 200, window: window)
    }

    /// How many papers that search finds (without fetching them), for the topic test in Filters.
    func count(keywords: [String], journals: [String]?, window: DateWindow) async throws -> Int {
        guard let term = Self.topicTerm(keywords: keywords, journals: journals) else { return 0 }
        return try await esearch(term: term, max: 0, sort: nil, days: nil, window: window).count
    }

    private static func topicTerm(keywords: [String], journals: [String]?) -> String? {
        guard !keywords.isEmpty, journals?.isEmpty != true else { return nil }
        let kw = keywords.map { t -> String in
            let quoted = t.contains(" ") && !t.hasPrefix("\"") ? "\"\(t)\"" : t
            return "\(quoted)[tiab]"
        }.joined(separator: " OR ")
        guard let journals else { return "(\(kw))" }
        let js = journals.map { "\"\($0)\"[ta]" }.joined(separator: " OR ")
        return "(\(kw)) AND (\(js))"
    }

    /// Runs any PubMed query, limited to papers added in the last `days` days (nil = any time).
    /// A `window` (exact days, inclusive) takes precedence over `days`.
    func search(term: String, days: Int?, max: Int = 200, sort: String? = nil, window: DateWindow? = nil) async throws -> [String] {
        try await esearch(term: term, max: max, sort: sort, days: days, window: window).ids
    }

    /// PubMed's esearch: the PMIDs (up to `max`) and the total number found.
    private func esearch(term: String, max: Int, sort: String?, days: Int?, window: DateWindow?) async throws -> (ids: [String], count: Int) {
        var form = URLComponents()
        var items = [
            URLQueryItem(name: "db", value: "pubmed"),
            URLQueryItem(name: "term", value: term),
            URLQueryItem(name: "retmax", value: String(max)),
            URLQueryItem(name: "retmode", value: "json"),
            URLQueryItem(name: "tool", value: "WeeklyPapers"),
        ]
        if let window {
            let w = window.strings("yyyy/MM/dd")
            items += [URLQueryItem(name: "mindate", value: w.from), URLQueryItem(name: "maxdate", value: w.to),
                      URLQueryItem(name: "datetype", value: "edat")]
        } else if let days {
            items += [URLQueryItem(name: "reldate", value: String(days)), URLQueryItem(name: "datetype", value: "edat")]
        }
        if let sort { items.append(URLQueryItem(name: "sort", value: sort)) }
        form.queryItems = items
        // POST: journal lists make queries too long for a URL.
        var req = URLRequest(url: URL(string: "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi")!)
        req.httpMethod = "POST"
        req.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        req.setValue(userAgent, forHTTPHeaderField: "User-Agent")
        req.httpBody = form.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B").data(using: .utf8)
        let (data, http) = try await send(req, source: "PubMed", limiter: .ncbi)
        if http.statusCode != 200 { throw SourceError.badResponse("PubMed", http.statusCode) }
        let obj = try JSONSerialization.jsonObject(with: data) as? [String: Any]
        let result = obj?["esearchresult"] as? [String: Any]
        return ((result?["idlist"] as? [String]) ?? [], Int(result?["count"] as? String ?? "") ?? 0)
    }

    /// Paper details from Europe PMC. Errata and retraction notices are dropped.
    func details(pmids: [String]) async throws -> [Paper] {
        var papers: [Paper] = []
        for start in stride(from: 0, to: pmids.count, by: 50) {
            let chunk = pmids[start..<min(start + 50, pmids.count)]
            var c = URLComponents(string: "https://www.ebi.ac.uk/europepmc/webservices/rest/search")!
            c.queryItems = [
                URLQueryItem(name: "query", value: "(" + chunk.map { "EXT_ID:\($0)" }.joined(separator: " OR ") + ") AND SRC:MED"),
                URLQueryItem(name: "format", value: "json"),
                URLQueryItem(name: "resultType", value: "core"),
                URLQueryItem(name: "pageSize", value: "100"),
            ]
            let data = try await getData(c.url!, source: "Europe PMC")
            guard let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let results = (obj["resultList"] as? [String: Any])?["result"] as? [[String: Any]] else { continue }
            papers += results.compactMap(Self.paper(from:))
        }
        return papers
    }

    static func paper(from r: [String: Any]) -> Paper? {
        guard let rawTitle = r["title"] as? String else { return nil }
        // PubMed records have a PMID; bioRxiv preprints (source PPR) don't, and are keyed by DOI.
        let pmid = r["pmid"] as? String
        let preprintDOI = pmid == nil && (r["source"] as? String) == "PPR" ? (r["doi"] as? String)?.lowercased() : nil
        guard pmid != nil || preprintDOI != nil else { return nil }
        let types = ((r["pubTypeList"] as? [String: Any])?["pubType"] as? [String]) ?? []
        if types.contains(where: { $0.lowercased().contains("erratum") || $0.lowercased().contains("retraction") }) { return nil }
        let title = HTML.text(rawTitle).replacingOccurrences(of: "\\.$", with: "", options: .regularExpression)
        let authorList = ((r["authorList"] as? [String: Any])?["author"] as? [[String: Any]]) ?? []
        let authors = authorList.compactMap { a -> String? in
            if let first = a["firstName"] as? String, let last = a["lastName"] as? String { return "\(first) \(last)" }
            return a["fullName"] as? String ?? a["collectiveName"] as? String
        }
        let journal = (r["journalInfo"] as? [String: Any])?["journal"] as? [String: Any]
        let abstract = (r["abstractText"] as? String).map(HTML.text)
        // Preprint server, from Europe PMC's publisher field: medRxiv, otherwise bioRxiv (as before).
        let publisher = ((r["bookOrReportDetails"] as? [String: Any])?["publisher"] as? String)?.lowercased() ?? ""
        let server: JournalID = publisher.contains("medrxiv") ? .medrxiv : .biorxiv
        return Paper(
            id: pmid.map { "pmid-\($0)" } ?? server.rawValue + "-" + (preprintDOI!.split(separator: "/", maxSplits: 1).last.map(String.init) ?? preprintDOI!),
            journal: pmid == nil ? server : .pubmed,
            title: title,
            authors: authors,
            firstAuthorFamily: authorList.first?["lastName"] as? String,
            authorDetails: authorList.map { a in
                AuthorName(given: a["firstName"] as? String ?? "", family: a["lastName"] as? String ?? (a["collectiveName"] as? String ?? ""),
                           initials: a["initials"] as? String,
                           orcid: (a["authorId"] as? [String: Any]).flatMap { ($0["type"] as? String) == "ORCID" ? $0["value"] as? String : nil })
            },
            date: (r["firstPublicationDate"] as? String) ?? "",
            isOpenAccess: pmid == nil || (r["isOpenAccess"] as? String) == "Y",   // preprints are free to read
            pages: nil,
            crossrefAbstract: (abstract?.isEmpty ?? true) ? nil : abstract,
            feedType: types.joined(separator: "|"),
            feedSummary: nil,
            pii: nil,
            journalName: pmid == nil ? server.name : (journal?["medlineAbbreviation"] as? String) ?? (journal?["isoabbreviation"] as? String),
            storedDOI: (r["doi"] as? String)?.lowercased(),
            pmcid: r["pmcid"] as? String,
            indexed: r["firstIndexDate"] as? String)
    }
}

// MARK: - Papers by ORCID iD (People)

extension PubMedClient {
    /// Europe PMC papers linked to an ORCID iD, either printed on the paper or claimed on ORCID:
    /// PubMed records and preprints. `publishedSince`: first published on or after that day.
    /// `indexed`: only papers Europe PMC added in that window (the weekly check).
    func papers(orcid: String, publishedSince: String?, indexed: DateWindow? = nil) async throws -> [Paper] {
        var query = "AUTHORID:\"\(orcid)\" AND (SRC:MED OR SRC:PPR)"
        if let publishedSince { query += " AND FIRST_PDATE:[\(publishedSince) TO 3000-12-31]" }
        if let indexed {
            let w = indexed.strings("yyyy-MM-dd")
            query += " AND FIRST_IDATE:[\(w.from) TO \(w.to)]"
        }
        return try await europePMCSearch(query)
    }

    /// Europe PMC records for DOIs (PubMed records and preprints), 25 per request.
    func papers(dois: [String]) async throws -> [Paper] {
        var papers: [Paper] = []
        for start in stride(from: 0, to: dois.count, by: 25) {
            let chunk = dois[start..<min(start + 25, dois.count)]
            let query = "(" + chunk.map { "DOI:\"\($0.replacingOccurrences(of: "\"", with: ""))\"" }.joined(separator: " OR ") + ") AND (SRC:MED OR SRC:PPR)"
            papers += try await europePMCSearch(query)
        }
        return papers
    }

    /// Every result of a Europe PMC search (full records), page by page.
    private func europePMCSearch(_ query: String) async throws -> [Paper] {
        var papers: [Paper] = []
        var cursor = "*"
        for _ in 0..<20 {   // at most 4,000 records
            var c = URLComponents(string: "https://www.ebi.ac.uk/europepmc/webservices/rest/search")!
            c.queryItems = [
                URLQueryItem(name: "query", value: query),
                URLQueryItem(name: "format", value: "json"),
                URLQueryItem(name: "resultType", value: "core"),
                URLQueryItem(name: "pageSize", value: "200"),
                URLQueryItem(name: "cursorMark", value: cursor),
            ]
            let data = try await getData(c.url!, source: "Europe PMC")
            guard let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let results = (obj["resultList"] as? [String: Any])?["result"] as? [[String: Any]] else { break }
            papers += results.compactMap(Self.paper(from:))
            guard results.count == 200, let next = obj["nextCursorMark"] as? String, next != cursor else { break }
            cursor = next
        }
        return papers
    }
}

extension OpenAlexClient {
    /// People's OpenAlex requests go one at a time, spaced out (OpenAlex allows a few a second and,
    /// without an API key, a small shared daily budget).
    static let peopleLimiter = RateLimiter(gap: 0.3)

    /// Works on the OpenAlex author profile for an ORCID iD (OpenAlex groups papers by author even
    /// when the iD isn't on the paper): PMIDs where known, otherwise DOIs. Research papers only
    /// (articles, reviews, letters, preprints), published on or after `since` ("yyyy-MM-dd").
    /// Nil if OpenAlex has no profile for the iD.
    func authorWorks(orcid: String, since: String?) async throws -> (pmids: [String], dois: [String])? {
        let author = try await getData(URL(string: "https://api.openalex.org/authors/orcid:\(orcid)?select=id,orcid")!,
                                       source: "OpenAlex", allowMissing: true, limiter: Self.peopleLimiter)
        // OpenAlex can answer with some other profile for an iD it doesn't know, so check the iD.
        guard let author, let obj = try? JSONSerialization.jsonObject(with: author) as? [String: Any],
              let theirs = obj["orcid"] as? String, Person.normOrcid(theirs) == Person.normOrcid(orcid),
              let id = (obj["id"] as? String)?.split(separator: "/").last else { return nil }
        var filter = "author.id:\(id),type:article|review|letter|preprint"
        if let since { filter += ",from_publication_date:\(since)" }
        var pmids: [String] = [], dois: [String] = []
        var cursor = "*"
        for _ in 0..<20 {   // at most 4,000 works
            var c = URLComponents(string: "https://api.openalex.org/works")!
            c.queryItems = [
                URLQueryItem(name: "filter", value: filter),
                URLQueryItem(name: "select", value: "doi,ids"),
                URLQueryItem(name: "per_page", value: "200"),
                URLQueryItem(name: "cursor", value: cursor),
            ]
            guard let data = try await getData(c.url!, source: "OpenAlex", allowMissing: false, limiter: Self.peopleLimiter),
                  let page = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let works = page["results"] as? [[String: Any]] else { break }
            for w in works {
                let ids = w["ids"] as? [String: Any] ?? [:]
                if let pmid = (ids["pmid"] as? String)?.split(separator: "/").last { pmids.append(String(pmid)) }
                else if let doi = w["doi"] as? String { dois.append(doi.replacingOccurrences(of: "https://doi.org/", with: "").lowercased()) }
            }
            guard works.count == 200, let next = (page["meta"] as? [String: Any])?["next_cursor"] as? String else { break }
            cursor = next
        }
        return (pmids, dois)
    }
}

// MARK: - ORCID registry (finding a person's ORCID iD; public API, no key)

struct ORCIDCandidate: Identifiable, Hashable {
    let orcid: String
    let name: String
    let institutions: [String]
    var matchesAffiliation = false
    var id: String { orcid }
}

enum ORCIDClient {
    /// Registry records for a name, with each person's **employers** (education is ignored).
    /// ORCID's search can't tell employment from education, so the affiliation word is checked
    /// against each candidate's employment records: those people are ranked first and marked.
    /// `autoPick` is set when the choice is unambiguous: one record for the name, or exactly one
    /// candidate whose employer matches the affiliation word.
    static func search(lastName: String, firstName: String, initials: String, affiliation: String) async throws
        -> (total: Int, candidates: [ORCIDCandidate], autoPick: String?) {
        let byName = try await query(lastName: lastName, firstName: firstName, initials: initials, affiliation: "", rows: 10)
        // People who mention the word anywhere (employment or education) — checked against employment below.
        var mentioning: [ORCIDCandidate] = []
        if !affiliation.isEmpty {
            mentioning = (try? await query(lastName: lastName, firstName: firstName, initials: initials, affiliation: affiliation, rows: 20))?.candidates ?? []
        }
        var seen = Set<String>()
        let pool = (mentioning + byName.candidates).filter { seen.insert($0.orcid).inserted }

        // Employment records for every candidate, in parallel.
        let employers: [String: [String]] = await withTaskGroup(of: (String, [String]).self) { group in
            for c in pool { group.addTask { (c.orcid, (try? await employments(of: c.orcid)) ?? []) } }
            var out: [String: [String]] = [:]
            for await (id, names) in group { out[id] = names }
            return out
        }

        let word = affiliation.lowercased()
        var list = pool.map { c -> ORCIDCandidate in
            let jobs = employers[c.orcid] ?? []
            return ORCIDCandidate(orcid: c.orcid, name: c.name, institutions: jobs,
                                  matchesAffiliation: !word.isEmpty && jobs.contains { $0.lowercased().contains(word) })
        }
        // Without an affiliation word, keep the people found by name only.
        if word.isEmpty { list = list.filter { c in byName.candidates.contains { $0.orcid == c.orcid } } }
        // With one, drop people who matched it only through education and aren't among the name results.
        else { list = list.filter { c in c.matchesAffiliation || byName.candidates.contains { $0.orcid == c.orcid } } }
        list.sort { $0.matchesAffiliation && !$1.matchesAffiliation }

        let matching = list.filter(\.matchesAffiliation)
        let autoPick: String?
        if byName.total == 1, let only = byName.candidates.first { autoPick = only.orcid }
        else if matching.count == 1 { autoPick = matching[0].orcid }
        else { autoPick = nil }
        return (byName.total, list, autoPick)
    }

    /// Employer names from a person's ORCID record, current jobs first.
    static func employments(of orcid: String) async throws -> [String] {
        var req = URLRequest(url: URL(string: "https://pub.orcid.org/v3.0/\(orcid)/employments")!)
        req.setValue(userAgent, forHTTPHeaderField: "User-Agent")
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        let (data, http) = try await send(req, source: "ORCID")
        guard http.statusCode == 200,
              let obj = try JSONSerialization.jsonObject(with: data) as? [String: Any] else { return [] }
        var current: [String] = []
        var past: [String] = []
        for group in obj["affiliation-group"] as? [[String: Any]] ?? [] {
            for summary in group["summaries"] as? [[String: Any]] ?? [] {
                guard let e = summary["employment-summary"] as? [String: Any],
                      let name = (e["organization"] as? [String: Any])?["name"] as? String else { continue }
                if e["end-date"] is NSNull || e["end-date"] == nil { current.append(name) } else { past.append(name) }
            }
        }
        var seen = Set<String>()
        return (current + past).filter { seen.insert($0).inserted }
    }

    private static func query(lastName: String, firstName: String, initials: String, affiliation: String, rows: Int) async throws
        -> (total: Int, candidates: [ORCIDCandidate]) {
        func clean(_ s: String) -> String { s.filter { $0.isLetter || $0 == "-" || $0 == " " || $0 == "'" } }
        var q = "family-name:\"\(clean(lastName))\""
        if !firstName.isEmpty {
            q += " AND given-names:\"\(clean(firstName))\""
        } else if let first = initials.first(where: { $0.isLetter }) {
            q += " AND given-names:\(first)*"
        }
        if !affiliation.isEmpty { q += " AND affiliation-org-name:\"\(clean(affiliation))\"" }
        var c = URLComponents(string: "https://pub.orcid.org/v3.0/expanded-search/")!
        c.queryItems = [URLQueryItem(name: "q", value: q), URLQueryItem(name: "rows", value: String(rows))]
        var req = URLRequest(url: c.url!)
        req.setValue(userAgent, forHTTPHeaderField: "User-Agent")
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        let (data, http) = try await send(req, source: "ORCID")
        if http.statusCode != 200 { throw SourceError.badResponse("ORCID", http.statusCode) }
        let obj = try JSONSerialization.jsonObject(with: data) as? [String: Any]
        let total = obj?["num-found"] as? Int ?? 0
        let results = obj?["expanded-result"] as? [[String: Any]] ?? []
        let candidates = results.compactMap { r -> ORCIDCandidate? in
            guard let id = r["orcid-id"] as? String else { return nil }
            let name = [r["given-names"] as? String, r["family-names"] as? String].compactMap { $0 }.joined(separator: " ")
            return ORCIDCandidate(orcid: id, name: name, institutions: r["institution-name"] as? [String] ?? [])
        }
        return (total, candidates)
    }
}

extension PubMedClient {
    /// PubMed's stopwords. It doesn't index them, and an AND with one of them finds nothing.
    private static let stopwords = Set("""
        a about again all almost also although always among an and another any are as at be because been before being
        between both but by can could did do does done due during each either enough especially etc for found from
        further had has have having here how however i if in into is it its itself just kg km made mainly make may mg
        might ml mm most mostly must nearly neither no nor obtained of often on our overall perhaps pmid quite rather
        really regarding seem seen several should show showed shown shows significantly since so some such than that
        the their theirs them then there therefore these they this those through thus to upon use used using various
        very was we were what when which while with within without would
        """.split(whereSeparator: \.isWhitespace).map(String.init))

    /// The words of a title worth searching PubMed for.
    static func titleWords(_ title: String) -> [String] {
        title.split(whereSeparator: { !$0.isLetter && !$0.isNumber && $0 != "-" }).map(String.init)
            .filter { !stopwords.contains($0.lowercased()) }
    }

    /// Imports: PubMed search by any of title words, author, journal (all must match), or PMIDs
    /// (comma/space separated, which override the other fields). Returns papers in PubMed's order.
    func searchFields(title: String, author: String, journal: String, pmid: String, doi: String = "") async throws -> [Paper] {
        let ids: [String]
        let pmids = pmid.split(whereSeparator: { $0 == "," || $0 == " " || $0 == ";" || $0.isNewline })
            .map { $0.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: "PMID:", with: "", options: .caseInsensitive) }
            .filter { !$0.isEmpty && $0.allSatisfy(\.isNumber) }
        if !pmids.isEmpty {
            ids = pmids
        } else {
            func clean(_ s: String) -> String {
                s.replacingOccurrences(of: "[", with: " ").replacingOccurrences(of: "]", with: " ")
                    .replacingOccurrences(of: "\"", with: " ").trimmingCharacters(in: .whitespaces)
            }
            var parts: [String] = []
            let words = Self.titleWords(clean(title))
            parts += words.map { "\($0)[ti]" }
            if !clean(author).isEmpty { parts.append("\(clean(author))[au]") }        // "Jared Rutter" or "Rutter J"
            if !clean(journal).isEmpty { parts.append("\"\(clean(journal))\"[jour]") }  // "Mol Cell" or "Molecular Cell"
            // DOIs (one or more; "https://doi.org/…" and "doi:" prefixes are fine), combined like the other fields.
            let dois = Self.dois(in: doi)
            if !dois.isEmpty { parts.append("(" + dois.map { "\($0)[doi]" }.joined(separator: " OR ") + ")") }
            guard !parts.isEmpty else { return [] }
            // Title searches by relevance; author/journal searches newest first.
            ids = try await search(term: parts.joined(separator: " AND "), days: nil, max: 100,
                                   sort: words.isEmpty ? "pub_date" : "relevance")
        }
        guard !ids.isEmpty else { return [] }
        let found = try await details(pmids: ids)
        let order = Dictionary(ids.enumerated().map { ($1, $0) }, uniquingKeysWith: { a, _ in a })
        return found.sorted { (order[$0.knownPMID ?? ""] ?? .max) < (order[$1.knownPMID ?? ""] ?? .max) }
    }

    /// bioRxiv (or medRxiv) preprints posted in the last `days` days whose title or abstract has any of
    /// the keywords (Europe PMC's preprint index; a trailing * works as in PubMed).
    func searchBioRxiv(keywords: [String], days: Int = 7, window: DateWindow? = nil, server: JournalID = .biorxiv) async throws -> [Paper] {
        guard !keywords.isEmpty else { return [] }
        var c = URLComponents(string: "https://www.ebi.ac.uk/europepmc/webservices/rest/search")!
        c.queryItems = [
            URLQueryItem(name: "query", value: Self.bioRxivQuery(keywords: keywords, days: days, window: window, server: server)),
            URLQueryItem(name: "format", value: "json"),
            URLQueryItem(name: "resultType", value: "core"),
            URLQueryItem(name: "pageSize", value: "200"),
        ]
        let data = try await getData(c.url!, source: "Europe PMC")
        guard let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let results = (obj["resultList"] as? [String: Any])?["result"] as? [[String: Any]] else { return [] }
        var seen = Set<String>()
        return results.compactMap(Self.paper(from:)).filter { $0.journal == server && seen.insert($0.id).inserted }
    }

    /// Letters, digits and a wildcard *: a keyword made only of these can go into a search unquoted.
    static let plainWord = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "*"))

    private static func bioRxivQuery(keywords: [String], days: Int, window: DateWindow?, server: JournalID) -> String {
        let kw = keywords.map { t -> String in
            let t = t.replacingOccurrences(of: "\"", with: "")
            // Quote anything that isn't one plain word: unquoted, "protein-protein" is searched as just "protein".
            return t.rangeOfCharacter(from: Self.plainWord.inverted) != nil ? "\"\(t)\"" : t
        }.joined(separator: " OR ")
        let (from, to) = (window ?? DateWindow(from: Calendar.current.date(byAdding: .day, value: -days, to: .now)!, to: .now))
            .strings("yyyy-MM-dd")
        return "TITLE_ABS:(\(kw)) AND SRC:PPR AND PUBLISHER:\"\(server.name)\" AND FIRST_PDATE:[\(from) TO \(to)]"
    }

    /// Imports: bioRxiv and medRxiv preprints by title words, author and/or DOIs (all must match), via
    /// Europe PMC. Skipped (empty) when a journal other than these is asked for.
    func searchBioRxivFields(title: String, author: String, journal: String, doi: String) async throws -> [Paper] {
        let j = journal.trimmingCharacters(in: .whitespaces).lowercased()
        guard j.isEmpty || j.contains("biorxiv") || j.contains("medrxiv") else { return [] }
        let publishers = j.contains("medrxiv") ? "\"medRxiv\"" : j.contains("biorxiv") ? "\"bioRxiv\"" : "(\"bioRxiv\" OR \"medRxiv\")"
        func clean(_ s: String) -> String {
            s.replacingOccurrences(of: "\"", with: " ").replacingOccurrences(of: "(", with: " ")
                .replacingOccurrences(of: ")", with: " ").trimmingCharacters(in: .whitespaces)
        }
        var parts: [String] = []
        let words = clean(title).split(whereSeparator: { !$0.isLetter && !$0.isNumber && $0 != "-" }).map(String.init)
        parts += words.map { "TITLE:\($0)" }
        if !clean(author).isEmpty { parts.append("AUTH:\"\(clean(author))\"") }   // "Jared Rutter" or "Rutter J"
        let dois = Self.dois(in: doi)
        if !dois.isEmpty { parts.append("(" + dois.map { "DOI:\"\($0)\"" }.joined(separator: " OR ") + ")") }
        guard !parts.isEmpty else { return [] }
        var c = URLComponents(string: "https://www.ebi.ac.uk/europepmc/webservices/rest/search")!
        var items = [
            URLQueryItem(name: "query", value: parts.joined(separator: " AND ") + " AND SRC:PPR AND PUBLISHER:" + publishers),
            URLQueryItem(name: "format", value: "json"),
            URLQueryItem(name: "resultType", value: "core"),
            URLQueryItem(name: "pageSize", value: "50"),
        ]
        if words.isEmpty { items.append(URLQueryItem(name: "sort", value: "P_PDATE_D desc")) }   // newest first unless searching a title
        c.queryItems = items
        let data = try await getData(c.url!, source: "Europe PMC")
        guard let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let results = (obj["resultList"] as? [String: Any])?["result"] as? [[String: Any]] else { return [] }
        var seen = Set<String>()
        return results.compactMap(Self.paper(from:)).filter { [.biorxiv, .medrxiv].contains($0.journal) && seen.insert($0.id).inserted }
    }

    /// The bioRxiv or medRxiv preprint with this DOI, if Europe PMC has it.
    func preprint(forDOI doi: String) async throws -> Paper? {
        try await searchBioRxivFields(title: "", author: "", journal: "", doi: doi).first
    }

    /// DOIs typed or pasted in a field: plain, "https://doi.org/…" or "doi:…", separated by commas/spaces.
    static func dois(in text: String) -> [String] {
        text.split(whereSeparator: { $0 == "," || $0 == " " || $0 == ";" || $0.isNewline })
            .map { d -> String in
                var d = d.trimmingCharacters(in: .whitespaces)
                for prefix in ["https://doi.org/", "http://doi.org/", "https://dx.doi.org/", "doi.org/", "doi:"] where d.lowercased().hasPrefix(prefix) {
                    d = String(d.dropFirst(prefix.count))
                }
                while let last = d.last, ".,;)".contains(last) { d.removeLast() }
                return d
            }
            .filter { $0.hasPrefix("10.") && $0.contains("/") }
    }

    /// The PubMed paper with this DOI, or nil if it isn't in PubMed.
    /// The DOI → PMID step asks PubMed itself (well under a second); Europe PMC's DOI search can take
    /// 10–20 s, so it's used only when PubMed can't be reached or gives more than one match.
    func paper(forDOI doi: String) async throws -> Paper? {
        var pmid: String?
        if let ids = try? await search(term: "\"\(doi)\"[doi]", days: nil, max: 2), ids.count <= 1 {
            pmid = ids.first   // none: not in PubMed
        } else {
            pmid = try await pmids(forDOIs: [doi]).values.first
        }
        guard let pmid else { return nil }
        // PubMed's own record first (fast); Europe PMC if PubMed can't be reached.
        var found = try? await record(pmid: pmid)
        if found == nil { found = try await details(pmids: [pmid]).first }
        guard let paper = found else { return nil }
        // PubMed matches DOIs loosely (as a publisher id); make sure it's really this paper.
        if let found = paper.storedDOI, found.lowercased() != doi.lowercased() { return nil }
        return paper
    }

    /// bioRxiv/medRxiv DOIs all start 10.1101/; only those are worth a (slow) preprint search.
    static func isPreprintDOI(_ doi: String) -> Bool { doi.hasPrefix("10.1101/") }

    /// DOI (lowercased) → PMID, from Europe PMC (which mirrors PubMed). Papers not in PubMed yet are left out.
    func pmids(forDOIs dois: [String]) async throws -> [String: String] {
        var result: [String: String] = [:]
        for start in stride(from: 0, to: dois.count, by: 25) {
            let chunk = dois[start..<min(start + 25, dois.count)]
            var c = URLComponents(string: "https://www.ebi.ac.uk/europepmc/webservices/rest/search")!
            c.queryItems = [
                URLQueryItem(name: "query", value: chunk.map { "DOI:\"\($0)\"" }.joined(separator: " OR ")),
                URLQueryItem(name: "format", value: "json"),
                URLQueryItem(name: "resultType", value: "lite"),
                URLQueryItem(name: "pageSize", value: "100"),
            ]
            let data = try await getData(c.url!, source: "Europe PMC")
            guard let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let results = (obj["resultList"] as? [String: Any])?["result"] as? [[String: Any]] else { continue }
            for r in results {
                if let pmid = r["pmid"] as? String, let doi = (r["doi"] as? String)?.lowercased() { result[doi] = pmid }
            }
        }
        return result
    }

    /// PMIDs for the people's PubMed queries over the last `days` days, or all time when nil
    /// (one request per person, newest first, up to 1000 each).
    func searchPeople(_ people: [Person], journals: [String]?, days: Int?, window: DateWindow? = nil) async throws -> [String] {
        var ids: [String] = []
        for person in people {
            var term = person.pubmedQuery
            if let journals, !journals.isEmpty {
                term = "(\(term)) AND (" + journals.map { "\"\($0)\"[ta]" }.joined(separator: " OR ") + ")"
            }
            ids += try await search(term: term, days: days, max: 1000, window: window)
        }
        var seen = Set<String>()
        return ids.filter { seen.insert($0).inserted }
    }
}

// MARK: - Subject feeds (RSS, published for feed readers)

enum FieldFeeds {
    /// Article ids currently listed in a field's RSS feed.
    static func members(of field: Field) async throws -> Set<String> {
        let rss = String(decoding: try await getData(field.feedURL, source: "Nature RSS"), as: UTF8.self)
        return Set(rss.allMatches(#"nature\.com/articles/([a-z0-9-]+)"#).map { $0[0] })
    }
}

// MARK: - PDFs (only when the user opens or downloads a paper)

enum PDFFetcher {
    /// Downloads a PDF with the given cookies. Throws `.notPDF` when the publisher answers with a
    /// web page instead (paywalled and no valid library session).
    static func download(from url: URL, cookies: [HTTPCookie], to destination: URL) async throws {
        let config = URLSessionConfiguration.ephemeral
        config.httpCookieStorage = HTTPCookieStorage()
        cookies.forEach { config.httpCookieStorage?.setCookie($0) }
        config.httpCookieAcceptPolicy = .always
        let session = URLSession(configuration: config)
        defer { session.finishTasksAndInvalidate() }

        var req = URLRequest(url: url)
        req.setValue(userAgent, forHTTPHeaderField: "User-Agent")
        let (tmp, resp) = try await session.download(for: req)
        guard let http = resp as? HTTPURLResponse else { throw SourceError.badResponse("Publisher", 0) }
        // 401/403: login required, or the publisher's bot check (Science, Cell) — the in-app browser handles both.
        if [401, 403].contains(http.statusCode) { throw SourceError.notPDF }
        guard http.statusCode == 200 else { throw SourceError.badResponse("Publisher", http.statusCode) }
        guard (http.mimeType ?? "").contains("pdf") else { throw SourceError.notPDF }

        try FileManager.default.createDirectory(at: destination.deletingLastPathComponent(), withIntermediateDirectories: true)
        if FileManager.default.fileExists(atPath: destination.path) { try FileManager.default.removeItem(at: destination) }
        try FileManager.default.moveItem(at: tmp, to: destination)
    }
}

// MARK: - Small HTML helpers

enum HTML {
    /// Strips tags, decodes entities and collapses whitespace.
    static func text(_ html: String) -> String {
        let noTags = html.replacingOccurrences(of: "<[^>]+>", with: " ", options: .regularExpression)
        return decode(noTags)
            .replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
            .replacingOccurrences(of: " ([,.;:)])", with: "$1", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    static func decode(_ s: String) -> String {
        guard s.contains("&") else { return s }
        let named = ["&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": "\"", "&#39;": "'", "&apos;": "'", "&nbsp;": " "]
        var out = s
        out = out.replacingMatches(#"&#[xX]([0-9a-fA-F]+);"#) { hex in
            UInt32(hex, radix: 16).flatMap(Unicode.Scalar.init).map { String(Character($0)) } ?? ""
        }
        out = out.replacingMatches(#"&#([0-9]+);"#) { dec in
            UInt32(dec).flatMap(Unicode.Scalar.init).map { String(Character($0)) } ?? ""
        }
        for (k, v) in named { out = out.replacingOccurrences(of: k, with: v) }
        return out
    }
}

extension String {
    /// Capture groups (excluding the whole match) of every match.
    func allMatches(_ pattern: String, limit: Int = .max) -> [[String]] {
        guard let re = try? NSRegularExpression(pattern: pattern) else { return [] }
        let ns = self as NSString
        var results: [[String]] = []
        for m in re.matches(in: self, range: NSRange(location: 0, length: ns.length)) {
            results.append((1..<max(m.numberOfRanges, 1)).map { i in
                let r = m.range(at: i)
                return r.location == NSNotFound ? "" : ns.substring(with: r)
            })
            if results.count >= limit { break }
        }
        return results
    }

    func replacingMatches(_ pattern: String, with transform: (String) -> String) -> String {
        guard let re = try? NSRegularExpression(pattern: pattern) else { return self }
        let ns = self as NSString
        var out = ""
        var last = 0
        for m in re.matches(in: self, range: NSRange(location: 0, length: ns.length)) {
            out += ns.substring(with: NSRange(location: last, length: m.range.location - last))
            out += transform(ns.substring(with: m.range(at: 1)))
            last = m.range.location + m.range.length
        }
        return out + ns.substring(from: last)
    }
}
