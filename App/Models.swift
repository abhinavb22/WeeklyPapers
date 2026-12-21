import Foundation

// MARK: - Journals

enum JournalID: String, Codable, CaseIterable, Identifiable {
    case nature, science, cell
    /// More go-to journals, one or two per field (Settings → Data → Weekly Journals). Off until ticked.
    case nejm, lancet, plosbiology, jacs, angewandte, prl, naturephysics, naturegeoscience, aguadvances
    case natureclimatechange, oneearth, cacm, naturemachineintelligence, naturematerials, natureenergy
    case natureneuroscience, neuron, annalsmath, noticesams, natureastronomy, natureecoevo, tree
    case naturehumanbehaviour, psychscience, pnas, scienceadvances
    /// Papers from PubMed (many journals), shown only in topic views. Not an issue journal.
    case pubmed
    /// bioRxiv preprints matching your topics (via Europe PMC). Not an issue journal.
    case biorxiv
    /// medRxiv preprints matching your topics (via Europe PMC). Not an issue journal.
    case medrxiv
    /// arXiv preprints matching your topics (Weekly ▸ arXiv), and found through Imports (export.arxiv.org API). Not an issue journal.
    case arxiv
    /// Added by hand (technical reports, theses, anything unpublished). Details are what you typed.
    case manual
    var id: String { rawValue }

    /// The journals whose issues the app can follow, field by field.
    static let issueJournals: [JournalID] = JournalField.allCases.flatMap(\.journals)
    /// On for new users, and the ones shown when setting up.
    static let flagship: [JournalID] = [.nature, .science, .cell]

    /// What the added journals need: (name, short name for file names, ISSN, DOI prefix, field, weekly issues, site).
    private struct Spec {
        let name: String, short: String, issn: String, doiPrefix: String
        let field: JournalField, weekly: Bool, site: PublisherSite
    }

    private var spec: Spec? {
        switch self {
        case .nejm: Spec(name: "NEJM", short: "NEJM", issn: "0028-4793", doiPrefix: "10.1056/", field: .medicine, weekly: true, site: .other)
        case .lancet: Spec(name: "The Lancet", short: "Lancet", issn: "0140-6736", doiPrefix: "10.1016/", field: .medicine, weekly: true, site: .other)
        case .plosbiology: Spec(name: "PLOS Biology", short: "PLOS Biol", issn: "1545-7885", doiPrefix: "10.1371/", field: .biology, weekly: false, site: .other)
        case .jacs: Spec(name: "JACS", short: "JACS", issn: "0002-7863", doiPrefix: "10.1021/", field: .chemistry, weekly: true, site: .other)
        case .angewandte: Spec(name: "Angewandte Chemie", short: "Angew Chem", issn: "1433-7851", doiPrefix: "10.1002/", field: .chemistry, weekly: true, site: .other)
        case .prl: Spec(name: "Physical Review Letters", short: "PRL", issn: "0031-9007", doiPrefix: "10.1103/", field: .physics, weekly: true, site: .other)
        case .naturephysics: Spec(name: "Nature Physics", short: "Nat Phys", issn: "1745-2473", doiPrefix: "10.1038/", field: .physics, weekly: false, site: .nature)
        case .naturegeoscience: Spec(name: "Nature Geoscience", short: "Nat Geosci", issn: "1752-0894", doiPrefix: "10.1038/", field: .earth, weekly: false, site: .nature)
        case .aguadvances: Spec(name: "AGU Advances", short: "AGU Adv", issn: "2576-604X", doiPrefix: "10.1029/", field: .earth, weekly: false, site: .other)
        case .natureclimatechange: Spec(name: "Nature Climate Change", short: "Nat Clim Change", issn: "1758-678X", doiPrefix: "10.1038/", field: .climate, weekly: false, site: .nature)
        case .oneearth: Spec(name: "One Earth", short: "One Earth", issn: "2590-3322", doiPrefix: "10.1016/", field: .climate, weekly: false, site: .cellPress)
        case .cacm: Spec(name: "Communications of the ACM", short: "Commun ACM", issn: "0001-0782", doiPrefix: "10.1145/", field: .computing, weekly: false, site: .other)
        case .naturemachineintelligence: Spec(name: "Nature Machine Intelligence", short: "Nat Mach Intell", issn: "2522-5839", doiPrefix: "10.1038/", field: .computing, weekly: false, site: .nature)
        case .naturematerials: Spec(name: "Nature Materials", short: "Nat Mater", issn: "1476-1122", doiPrefix: "10.1038/", field: .materials, weekly: false, site: .nature)
        case .natureenergy: Spec(name: "Nature Energy", short: "Nat Energy", issn: "2058-7546", doiPrefix: "10.1038/", field: .materials, weekly: false, site: .nature)
        case .natureneuroscience: Spec(name: "Nature Neuroscience", short: "Nat Neurosci", issn: "1097-6256", doiPrefix: "10.1038/", field: .neuroscience, weekly: false, site: .nature)
        case .neuron: Spec(name: "Neuron", short: "Neuron", issn: "0896-6273", doiPrefix: "10.1016/", field: .neuroscience, weekly: true, site: .cellPress)
        case .annalsmath: Spec(name: "Annals of Mathematics", short: "Ann Math", issn: "0003-486X", doiPrefix: "10.4007/", field: .mathematics, weekly: false, site: .other)
        case .noticesams: Spec(name: "Notices of the AMS", short: "Notices AMS", issn: "0002-9920", doiPrefix: "10.1090/", field: .mathematics, weekly: false, site: .other)
        case .natureastronomy: Spec(name: "Nature Astronomy", short: "Nat Astron", issn: "2397-3366", doiPrefix: "10.1038/", field: .astronomy, weekly: false, site: .nature)
        case .natureecoevo: Spec(name: "Nature Ecology & Evolution", short: "Nat Ecol Evol", issn: "2397-334X", doiPrefix: "10.1038/", field: .ecology, weekly: false, site: .nature)
        case .tree: Spec(name: "Trends in Ecology & Evolution", short: "Trends Ecol Evol", issn: "0169-5347", doiPrefix: "10.1016/", field: .ecology, weekly: false, site: .cellPress)
        case .naturehumanbehaviour: Spec(name: "Nature Human Behaviour", short: "Nat Hum Behav", issn: "2397-3374", doiPrefix: "10.1038/", field: .psychology, weekly: false, site: .nature)
        case .psychscience: Spec(name: "Psychological Science", short: "Psychol Sci", issn: "0956-7976", doiPrefix: "10.1177/", field: .psychology, weekly: false, site: .other)
        case .pnas: Spec(name: "PNAS", short: "PNAS", issn: "0027-8424", doiPrefix: "10.1073/", field: .multidisciplinary, weekly: true, site: .other)
        case .scienceadvances: Spec(name: "Science Advances", short: "Sci Adv", issn: "2375-2548", doiPrefix: "10.1126/", field: .multidisciplinary, weekly: true, site: .science)
        default: nil
        }
    }

    /// The field a journal is listed under in Settings.
    var field: JournalField {
        switch self {
        case .nature, .science: .multidisciplinary
        case .cell: .biology
        default: spec?.field ?? .multidisciplinary
        }
    }

    /// Weekly (or fortnightly) issues; monthly journals look further back for their latest issue.
    var isWeekly: Bool { spec?.weekly ?? true }

    /// Whose website the papers are on, which decides how links and PDFs work.
    var site: PublisherSite {
        switch self {
        case .nature: .nature
        case .science: .science
        case .cell: .cellPress
        default: spec?.site ?? .other
        }
    }

    var name: String {
        switch self {
        case .nature: "Nature"
        case .science: "Science"
        case .cell: "Cell"
        case .pubmed: "PubMed"
        case .biorxiv: "bioRxiv"
        case .medrxiv: "medRxiv"
        case .arxiv: "arXiv"
        case .manual: "Report"
        default: spec?.name ?? rawValue
        }
    }

    /// ISSN Crossref knows the journal by.
    var issn: String {
        switch self {
        case .nature: "1476-4687"
        case .science: "1095-9203"
        case .cell: "0092-8674"
        case .pubmed, .biorxiv, .medrxiv, .arxiv, .manual: ""
        default: spec?.issn ?? ""
        }
    }

    var doiPrefix: String {
        switch self {
        case .nature: "10.1038/"
        case .science: "10.1126/"
        case .cell: "10.1016/"
        case .pubmed, .biorxiv, .medrxiv, .arxiv, .manual: ""
        default: spec?.doiPrefix ?? ""
        }
    }

    /// The journal's own table-of-contents RSS feed, which labels each item's type.
    var tocFeed: URL? {
        switch self {
        case .nature: nil   // types come from the Springer Nature API / OpenAlex
        case .science: URL(string: "https://www.science.org/action/showFeed?type=etoc&feed=rss&jc=science")
        case .cell: URL(string: "https://www.cell.com/cell/current.rss")
        default: nil
        }
    }

    /// Sites that don't work inside the app's built-in browser open PDFs in the user's regular
    /// browser instead (the app picks the PDF up from Downloads). Cell: redirect loops and "use your
    /// default browser". Science: a human/robot check that the built-in browser can't show.
    /// PubMed papers come from many publishers, most with their own checks, so they go through the browser too.
    /// bioRxiv puts a bot check in front of its PDFs, so it opens in the browser too (never bypassed).
    /// Added journals: nature.com works inside the app like Nature; every other publisher goes through the browser.
    var opensInDefaultBrowser: Bool {
        switch self {
        case .cell, .science, .pubmed, .biorxiv, .medrxiv, .manual: true
        case .nature, .arxiv: false
        default: site != .nature
        }
    }

    /// Why the PDF opens in the regular browser, shown in the reader.
    var browserReason: String {
        switch self {
        case .science: "Science asks you to confirm you're a person before showing PDFs, which only works in your regular browser. The PDF has opened there, where your saved logins work too."
        case .cell: "Cell's site doesn't work inside Weekly Papers, so the PDF has opened in your regular browser, where your saved logins work."
        case .nature: "Nature's site didn't work inside Weekly Papers, so the PDF has opened in your regular browser."
        case .pubmed: "This paper is from PubMed, so the journal's page has opened in your regular browser (through your library proxy if one is set). Download the PDF there; it's picked up from Downloads (or drop it on this window)."
        case .manual: "This paper was added by hand without a PDF, so its link has opened in your regular browser. Download the PDF there; it's picked up from Downloads (or drop it on this window, or use “Use downloaded PDF…”)."
        case .arxiv: "arXiv's PDF didn't open inside Weekly Papers, so it has opened in your regular browser. Download it there; it's picked up from Downloads (or drop it on this window)."
        case .medrxiv: "medRxiv checks that you're a person before giving out PDFs, so the preprint has opened in your regular browser. Click Download PDF there; it's picked up from Downloads (or drop it on this window)."
        case .biorxiv: "bioRxiv checks that you're a person before giving out PDFs, so the preprint has opened in your regular browser. Click Download PDF there; it's picked up from Downloads (or drop it on this window)."
        default: "\(name)'s site works best in your regular browser, where your saved and library sign-ins work, so the paper has opened there. Download the PDF there; it's picked up from Downloads (or drop it on this window)."
        }
    }

    /// Whether PDFs can be fetched directly. Science and Cell put PDFs behind a browser check,
    /// so they're only opened in the in-app browser, never downloaded in the background.
    var allowsBackgroundDownload: Bool { site == .nature }

    /// Short journal name used in saved file names.
    var abbreviation: String { spec?.short ?? name }

    var publisherSite: String {
        switch self {
        case .nature: "nature.com"
        case .science: "science.org"
        case .cell: "cell.com"
        case .pubmed: "the publisher's site"
        case .biorxiv: "bioRxiv"
        case .medrxiv: "medRxiv"
        case .arxiv: "arXiv"
        case .manual: "its website"
        default:
            switch site {
            case .nature: "nature.com"
            case .science: "science.org"
            case .cellPress: "cell.com"
            case .other: "the publisher's site"
            }
        }
    }
}

/// Whose website a journal's papers are on.
enum PublisherSite {
    case nature      // nature.com: opens inside the app, open-access PDFs can download in the background
    case science     // science.org: a person check, so the regular browser
    case cellPress   // cell.com: the regular browser; PDF links from the PII
    case other       // doi.org in the regular browser
}

/// Fields in Settings → Data → Weekly Journals, each with its go-to journals.
enum JournalField: String, CaseIterable, Identifiable {
    case multidisciplinary, medicine, biology, neuroscience, chemistry, physics, materials
    case earth, climate, ecology, astronomy, computing, mathematics, psychology
    var id: String { rawValue }

    var title: String {
        switch self {
        case .multidisciplinary: "All sciences"
        case .medicine: "Medicine"
        case .biology: "Biology"
        case .neuroscience: "Neuroscience"
        case .chemistry: "Chemistry"
        case .physics: "Physics"
        case .materials: "Materials & energy"
        case .earth: "Earth sciences"
        case .climate: "Climate & environment"
        case .ecology: "Ecology & evolution"
        case .astronomy: "Astronomy"
        case .computing: "Computer science"
        case .mathematics: "Mathematics"
        case .psychology: "Psychology & behaviour"
        }
    }

    /// Asked when setting up ("What's your field?"); "All sciences" stands for several or other fields.
    var question: String {
        switch self {
        case .multidisciplinary: "Several fields / other"
        case .biology: "Biology & biochemistry (life sciences)"
        default: title
        }
    }

    /// The 3–4 journals ticked for a new user in this field (more can be added in Settings → Data).
    /// Life sciences get Nature, Science and Cell; other fields get Nature and Science plus their own.
    var starterJournals: [JournalID] {
        switch self {
        case .multidisciplinary: [.nature, .science, .pnas]
        case .biology: [.nature, .science, .cell]
        case .medicine: [.nejm, .lancet, .nature, .science]
        case .neuroscience: [.nature, .science, .cell, .neuron]
        case .chemistry: [.nature, .science, .jacs, .angewandte]
        case .physics: [.nature, .science, .prl, .naturephysics]
        case .materials: [.nature, .science, .naturematerials, .natureenergy]
        case .earth: [.nature, .science, .naturegeoscience, .aguadvances]
        case .climate: [.nature, .science, .natureclimatechange, .oneearth]
        case .ecology: [.nature, .science, .natureecoevo, .tree]
        case .astronomy: [.nature, .science, .natureastronomy]
        case .computing: [.nature, .science, .naturemachineintelligence, .cacm]
        case .mathematics: [.annalsmath, .noticesams, .pnas]
        case .psychology: [.nature, .science, .naturehumanbehaviour, .psychscience]
        }
    }

    /// The order fields are offered in when setting up: life sciences first.
    static let questionOrder: [JournalField] = [
        .biology, .medicine, .neuroscience, .chemistry, .physics, .materials, .earth, .climate,
        .ecology, .astronomy, .computing, .mathematics, .psychology, .multidisciplinary,
    ]

    /// In the order they're listed.
    var journals: [JournalID] {
        switch self {
        case .multidisciplinary: [.nature, .science, .pnas, .scienceadvances]
        case .medicine: [.nejm, .lancet]
        case .biology: [.cell, .plosbiology]
        case .neuroscience: [.natureneuroscience, .neuron]
        case .chemistry: [.jacs, .angewandte]
        case .physics: [.prl, .naturephysics]
        case .materials: [.naturematerials, .natureenergy]
        case .earth: [.naturegeoscience, .aguadvances]
        case .climate: [.natureclimatechange, .oneearth]
        case .ecology: [.natureecoevo, .tree]
        case .astronomy: [.natureastronomy]
        case .computing: [.cacm, .naturemachineintelligence]
        case .mathematics: [.annalsmath, .noticesams]
        case .psychology: [.naturehumanbehaviour, .psychscience]
        }
    }
}

// MARK: - Content types

/// What kind of item a paper is. The widget shows everything the week's issues print outside their
/// research sections (news, opinion, books, careers, previews), and leaves out research and reviews.
enum ContentType: String, Codable, CaseIterable, Identifiable {
    case research, review, news, other
    var id: String { rawValue }

    static let main: [ContentType] = [.news, .research, .review]

    var title: String {
        switch self {
        case .news: "News"
        case .research: "Research articles"
        case .review: "Reviews"
        case .other: "Other"
        }
    }

    var singular: String {
        switch self {
        case .news: "News"
        case .research: "Article"
        case .review: "Review"
        case .other: "Other"
        }
    }

    private static func normalize(_ s: String?) -> String {
        (s ?? "").lowercased()
            .replacingOccurrences(of: " and ", with: "&")
            .replacingOccurrences(of: "and", with: "&")
            .replacingOccurrences(of: " ", with: "")
    }

    /// Classifies an item using, in order of trust: the journal's own label (TOC feed or Springer
    /// API), then OpenAlex's coarse type and journal-specific hints.
    static func classify(_ p: Paper, springerType: String?, openAlexType: String?) -> ContentType {
        switch p.journal {
        case .nature:
            // DOI pattern: s41586-… is research content, d41586-… is magazine content.
            let t = normalize(springerType)
            if p.id.hasPrefix("s") {
                if !t.isEmpty {
                    if t.contains("review") { return .review }
                    if t == "article" || t == "originalpaper" || t == "letter" || t == "analysis" { return .research }
                    if t.contains("perspective") || t.contains("matters") || t.contains("reply") { return .other }
                }
                return openAlexType == "review" ? .review : .research
            }
            // Only trust a specific magazine type; a generic "Article"/"OriginalPaper" says nothing.
            if t.hasPrefix("news") && !t.contains("news&views") && !t.contains("newsviews") { return .news }
            let magazine = ["editorial", "comment", "correspondence", "review", "feature", "highlight",
                            "worldview", "career", "obituary", "outlook", "news&views", "newsviews", "books",
                            "whereiwork", "futures", "natureindex", "spotlight", "toolbox", "technology"]
            if magazine.contains(where: { t.contains($0) }) { return .other }
            return openAlexType == "other" ? .news : .other

        case .science:
            let t = normalize(p.feedType)
            if !t.isEmpty {
                if t == "researcharticle" || t == "report" || t == "researcharticles" || t == "reports" { return .research }
                if t.contains("review") && !t.contains("books") { return .review }
                if t == "indepth" || t == "feature" || t.hasPrefix("news") || t == "inbrief" { return .news }
                return .other
            }
            if openAlexType == "review" { return .review }
            return p.hasAbstract && openAlexType == "article" ? .research : .other

        case .pubmed:
            // PubMed publication types, e.g. "Review|Journal Article", "News", "Editorial".
            let types = (p.feedType ?? "").lowercased().split(separator: "|").map { $0.trimmingCharacters(in: .whitespaces) }
            if types.contains(where: { $0.contains("review") && !$0.contains("peer") }) { return .review }
            if types.contains("news") || types.contains("newspaper article") { return .news }
            let other = ["editorial", "comment", "letter", "erratum", "published erratum", "retraction", "biography", "interview", "preprint"]
            if types.contains(where: { t in other.contains(t) }) { return .other }
            return .research

        case .manual:
            // Your own type label: reviews as reviews, everything else (reports, theses…) with research.
            return (p.feedType ?? "").lowercased().contains("review") ? .review : .research

        case .biorxiv, .medrxiv, .arxiv:
            // Preprints are research unless the title says otherwise.
            return p.title.lowercased().hasPrefix("review") ? .review : .research

        case .cell:
            let t = normalize(p.feedType)
            if !t.isEmpty {
                if t == "article" || t == "resource" || t == "shortarticle" || t == "report" { return .research }
                if t.contains("review") && !t.contains("preview") { return .review }   // "Preview" is commentary
                return .other
            }
            if openAlexType == "review" { return .review }
            // Cell research papers have STAR Methods pages like "7660-7676.e11".
            return (p.pages ?? "").contains(".e") ? .research : .other

        default:
            // The added journals have no type labels of their own: go by OpenAlex. Many publishers
            // don't give Crossref abstracts, so an unknown type counts as research.
            if openAlexType == "review" { return .review }
            if ["editorial", "letter", "erratum", "paratext", "retraction", "other"].contains(openAlexType ?? "") {
                // Letters journals (PRL) publish research as "letter"; keep those with abstracts.
                return openAlexType == "letter" && p.hasAbstract ? .research : .other
            }
            // nature.com magazine pieces (News & Views, editorials) have no abstract.
            if p.journal.site == .nature, !p.hasAbstract, openAlexType == nil { return .other }
            return .research
        }
    }
}

// MARK: - Papers and issues

/// An item in an issue (from Crossref, enriched with the journal's TOC feed).
struct Paper: Codable, Identifiable, Hashable {
    var id: String              // DOI suffix, e.g. "s41586-026-11231-x", "science.aem8439", "j.cell.2026.10.037"
    var journal: JournalID
    var title: String
    var authors: [String]
    var firstAuthorFamily: String? = nil   // first author's surname (Crossref "family")
    var authorDetails: [AuthorName]? = nil  // structured names (for following people)
    var date: String            // online publication date, "2026-11-25"
    var isOpenAccess: Bool      // Creative Commons licence in Crossref
    var pages: String?
    var crossrefAbstract: String?
    var feedType: String?       // the journal's own label, e.g. "Research Article", "In Depth", "Preview"
    var feedSummary: String?    // short summary from the TOC feed (Cell's "In Brief")
    var pii: String?            // Elsevier id, used for Cell PDF links
    // PubMed papers only:
    var journalName: String? = nil   // NLM abbreviation, e.g. "Mol Cell"
    var storedDOI: String? = nil
    var pmcid: String? = nil         // PubMed Central id for open-access papers, e.g. "PMC13678827"
    /// PubMed id, when known (PubMed papers have it in their id; others are looked up by DOI).
    var pmid: String? = nil
    /// Papers added by hand: the web page you gave for it, if any.
    var link: String? = nil
    /// Europe PMC papers: the day Europe PMC first listed it ("2026-12-09"). Weekly ▸ People shows
    /// people's papers first listed last week (publication dates are too uneven for that).
    var indexed: String? = nil

    /// arXiv papers: the arXiv id ("2401.12345" or "hep-th/0601001"), kept in the id as "arxiv-…".
    var arxivID: String? { id.hasPrefix("arxiv-") ? String(id.dropFirst(6)).replacingOccurrences(of: "_", with: "/") : nil }

    /// The paper's PubMed page, when its PMID is known.
    var pubmedPageURL: URL? { knownPMID.flatMap { URL(string: "https://pubmed.ncbi.nlm.nih.gov/\($0)/") } }

    /// The PMID from either place.
    var knownPMID: String? { pmid ?? (id.hasPrefix("pmid-") ? String(id.dropFirst(5)) : nil) }

    var doi: String { storedDOI ?? (journal == .manual ? "" : journal.doiPrefix + id) }

    /// Journal name to show: the PubMed journal for PubMed papers, otherwise Nature/Science/Cell.
    var displayJournal: String { journalName ?? journal.name }

    /// Text a downloaded PDF's file name is likely to contain (used to spot it in Downloads).
    var downloadKey: String {
        if let pii { return pii }
        if let pmcid { return pmcid }
        if journal == .arxiv { return arxivID ?? id }   // arXiv PDFs are named like "2401.12345v2.pdf"
        if journal == .pubmed || journal == .biorxiv || journal == .medrxiv { return storedDOI.flatMap { $0.split(separator: "/").last.map(String.init) } ?? id }
        return id
    }

    /// Every piece of text a downloaded PDF of this paper may be named with. PubMed papers can come
    /// from PubMed Central (PMCID) or the journal (DOI suffix, e.g. "j.cell.2026.08.056", or PMID).
    var downloadKeys: [String] {
        var keys = [downloadKey]
        if journal == .pubmed {
            if let pmcid { keys.append(pmcid) }
            if let doi = storedDOI, let last = doi.split(separator: "/").last { keys.append(String(last)) }
            if let pmid = knownPMID { keys.append(pmid) }
        }
        return Array(Set(keys))
    }

    /// "LastName_year_journal_First-words-of-the-title.pdf", e.g.
    /// "Wang_2026_Cell_Mitochondrial-ATP-promotes-T-cell-differentiation.pdf".
    /// ASCII only (accents dropped); the title part is capped at 60 characters on whole words.
    var suggestedFileName: String {
        func ascii(_ s: String) -> String {
            s.folding(options: .diacriticInsensitive, locale: Locale(identifier: "en_US_POSIX"))
        }
        let surname = firstAuthorFamily ?? authors.first?.split(separator: " ").last.map(String.init) ?? ""
        var last = ascii(surname).filter { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-") }
        if last.isEmpty { last = "Anon" }
        let year = date.count >= 4 ? String(date.prefix(4)) : "n.d."
        let cleaned: [Character] = ascii(title).map { (c: Character) -> Character in
            c.isASCII && (c.isLetter || c.isNumber) ? c : " "
        }
        let words: [String] = String(cleaned).split(separator: " ").map(String.init)
        var titlePart = ""
        for w in words {
            let next = titlePart.isEmpty ? w : titlePart + "-" + w
            if next.count > 60 { break }
            titlePart = next
        }
        if titlePart.isEmpty { titlePart = String(words.first?.prefix(60) ?? "Untitled") }
        let journalPart = (journalName.map { ascii($0) } ?? journal.abbreviation)
            .filter { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == " ") }
            .split(separator: " ").joined(separator: "-")
        return "\(last)_\(year)_\(journalPart)_\(titlePart).pdf"
    }
    var hasAbstract: Bool { !(crossrefAbstract ?? "").isEmpty }

    /// "Reply to Sonmez: …" — an author answering a letter about their paper. It's the tail of a
    /// correspondence thread and reads as nothing on its own, so the widget leaves it out.
    var isLetterReply: Bool { title.lowercased().hasPrefix("reply to") }

    var articleURL: URL {
        switch journal {
        case .nature: URL(string: "https://www.nature.com/articles/\(id)")!
        case .science: URL(string: "https://www.science.org/doi/\(doi)")!
        case .cell: URL(string: "https://doi.org/\(doi)")!
        case .biorxiv, .medrxiv: URL(string: "https://doi.org/\(doi)")!
        case .arxiv: URL(string: "https://arxiv.org/abs/\(arxivID ?? id)")!
        case .manual:
            link.flatMap(URL.init(string:))
                ?? storedDOI.flatMap { URL(string: "https://doi.org/\($0)") }
                ?? URL(string: "https://scholar.google.com/scholar?q=" + (title.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? ""))!
        case .pubmed:
            storedDOI.flatMap { URL(string: "https://doi.org/\($0)") }
                ?? URL(string: "https://pubmed.ncbi.nlm.nih.gov/\(id.replacingOccurrences(of: "pmid-", with: ""))/")!
        default:
            switch journal.site {
            case .nature: URL(string: "https://www.nature.com/articles/\(id)")!
            case .science: URL(string: "https://www.science.org/doi/\(doi)")!
            case .cellPress, .other: URL(string: "https://doi.org/\(doi)")!
            }
        }
    }

    var pdfURL: URL {
        switch journal {
        case .nature: URL(string: "https://www.nature.com/articles/\(id).pdf")!
        case .science: URL(string: "https://www.science.org/doi/pdf/\(doi)")!
        case .cell:
            if let pii, let encoded = pii.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "-"))) {
                URL(string: "https://www.cell.com/action/showPdf?pii=\(encoded)")!
            } else {
                articleURL
            }
        case .biorxiv, .medrxiv: articleURL   // the preprint's page; its Download PDF button is behind a bot check
        case .arxiv: URL(string: "https://arxiv.org/pdf/\(arxivID ?? id)")!   // free to read; fetched only when you open it
        case .manual: link.flatMap(URL.init(string:)).flatMap { $0.pathExtension.lowercased() == "pdf" ? $0 : nil } ?? articleURL
        case .pubmed:
            // The DOI: straight to the journal's own page (the published version), where the PDF
            // is one click away. (Europe PMC's PDF link gave author manuscripts, and sometimes failed.)
            // Without a DOI, the PubMed page.
            articleURL
        default:
            switch journal.site {
            case .nature: URL(string: "https://www.nature.com/articles/\(id).pdf")!
            case .science: URL(string: "https://www.science.org/doi/pdf/\(doi)")!
            case .cellPress:
                if let pii, let encoded = pii.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "-"))) {
                    URL(string: "https://www.cell.com/action/showPdf?pii=\(encoded)")!
                } else {
                    articleURL
                }
            case .other: articleURL   // the article page; the PDF is a click away there
            }
        }
    }
}

/// Extra metadata from the Springer Nature API (needs the user's free API key).
struct ArticleDetail: Codable, Hashable {
    var abstract: String
    var keywords: [String]
    var articleType: String?    // e.g. "Article", "News & Views", when the API provides it
}

struct Issue: Codable, Hashable {
    var journal: JournalID
    var volume: String
    var number: String
    var dateText: String        // "26 November 2026"
    var papers: [Paper]
    var tocPageURL: URL? = nil  // the issue's page on the journal site (Cell: where "Download full issue" is)

    var label: String { "Vol \(volume) · Issue \(number)" }

    var shortDate: String {
        let f = DateFormatter(); f.locale = Locale(identifier: "en_GB"); f.dateFormat = "d MMMM yyyy"
        guard let d = f.date(from: dateText) else { return dateText }
        f.dateFormat = "d MMM yyyy"
        return f.string(from: d)
    }

    /// Folder name used for downloads, e.g. "2026-11-26 — Nature Vol 659 Issue 8142".
    var folderName: String {
        let f = DateFormatter(); f.locale = Locale(identifier: "en_GB"); f.dateFormat = "d MMMM yyyy"
        var prefix = ""
        if let d = f.date(from: dateText) { f.dateFormat = "yyyy-MM-dd"; prefix = f.string(from: d) + " — " }
        return "\(prefix)\(journal.name) Vol \(volume) Issue \(number)"
    }
}

/// Broad subject areas for the field filters. Membership comes from Nature's subject RSS feeds
/// (nature.com/subjects/<slug>/nature.rss) and, for every journal, OpenAlex's topic classification.
enum Field: String, CaseIterable, Codable, Identifiable {
    case physics
    case chemistry
    case materialsScience = "materials-science"
    case astronomy = "astronomy-and-planetary-science"
    case mathematics = "mathematics-and-computing"
    case engineering
    case earthEnvironment = "earth-and-environmental-sciences"
    case ecology
    case biology = "biological-sciences"
    case health = "health-sciences"
    case society = "scientific-community-and-society"

    var id: String { rawValue }

    var title: String {
        switch self {
        case .physics: "Physics"
        case .chemistry: "Chemistry"
        case .materialsScience: "Materials science"
        case .astronomy: "Astronomy & planetary science"
        case .mathematics: "Mathematics & computing"
        case .engineering: "Engineering"
        case .earthEnvironment: "Earth & environmental sciences"
        case .ecology: "Ecology"
        case .biology: "Biological sciences"
        case .health: "Health sciences"
        case .society: "Scientific community & society"
        }
    }

    var feedURL: URL { URL(string: "https://www.nature.com/subjects/\(rawValue)/nature.rss")! }

    /// Maps an OpenAlex field/subfield (Scopus-style classification) to one of these areas.
    static func from(openAlexField field: String, subfield: String?) -> Field? {
        switch subfield ?? "" {
        case "Astronomy and Astrophysics": return .astronomy
        case "Ecology, Evolution, Behavior and Systematics", "Ecology", "Nature and Landscape Conservation": return .ecology
        default: break
        }
        switch field {
        case "Physics and Astronomy": return .physics
        case "Chemistry", "Chemical Engineering": return .chemistry
        case "Materials Science": return .materialsScience
        case "Mathematics", "Computer Science", "Decision Sciences": return .mathematics
        case "Engineering", "Energy": return .engineering
        case "Earth and Planetary Sciences", "Environmental Science": return .earthEnvironment
        case "Agricultural and Biological Sciences", "Biochemistry, Genetics and Molecular Biology",
             "Immunology and Microbiology", "Neuroscience": return .biology
        case "Medicine", "Nursing", "Pharmacology, Toxicology and Pharmaceutics", "Dentistry",
             "Health Professions", "Veterinary": return .health
        case "Psychology", "Social Sciences", "Economics, Econometrics and Finance",
             "Business, Management and Accounting", "Arts and Humanities": return .society
        default: return nil
        }
    }
}

/// What OpenAlex knows about a paper: coarse type, subject areas and (often only for open access) the abstract.
struct OpenAlexInfo: Codable, Hashable {
    var type: String?
    var fields: [Field]
    var abstract: String?
}

// MARK: - PubMed journals

/// Journals searched on PubMed for topic papers, by their NLM abbreviation (as PubMed's [ta] field
/// expects). Every abbreviation was checked against PubMed. All are on by default; each can be
/// switched off in Settings, and more can be added there.
enum PubMedCatalog {
    static let groups: [(name: String, journals: [String])] = [
        ("Nature family", ["Nature", "Nat Aging", "Nat Biomed Eng", "Nat Biotechnol", "Nat Cancer", "Nat Cardiovasc Res", "Nat Cell Biol", "Nat Chem", "Nat Chem Biol", "Nat Commun", "Nat Genet", "Nat Immunol", "Nat Med", "Nat Metab", "Nat Methods", "Nat Microbiol", "Nat Neurosci", "Nat Struct Mol Biol", "Commun Biol", "Nat Rev Mol Cell Biol", "Nat Rev Drug Discov", "Nat Rev Cancer", "Nat Rev Endocrinol"]),
        ("Science family", ["Science", "Sci Adv", "Sci Transl Med", "Sci Signal", "Sci Immunol"]),
        ("Cell Press", ["Cell", "Mol Cell", "Cell Metab", "Cell Rep", "Dev Cell", "Cancer Cell", "Immunity", "Neuron", "Cell Stem Cell", "Cell Host Microbe", "Cell Chem Biol", "Cell Syst", "Structure", "Curr Biol", "Cell Genom", "Cell Rep Med", "Mol Ther", "Trends Biochem Sci", "Trends Cell Biol", "Trends Endocrinol Metab"]),
        ("Lancet family", ["Lancet", "Lancet Oncol", "Lancet Neurol", "Lancet Diabetes Endocrinol", "Lancet Child Adolesc Health", "Lancet Infect Dis", "EBioMedicine"]),
        ("Biochemistry & molecular biology", ["J Biol Chem", "J Mol Biol", "Biochemistry", "Biochem J", "FEBS J", "EMBO J", "EMBO Rep", "Nucleic Acids Res", "Genes Dev", "J Cell Biol", "Mol Biol Cell", "PLoS Biol", "Elife", "Proc Natl Acad Sci U S A", "Autophagy", "Redox Biol"]),
        ("Medicine & pediatrics", ["N Engl J Med", "JAMA", "JAMA Pediatr", "Pediatrics", "BMJ", "J Clin Invest", "JCI Insight"]),
        ("Chemistry", ["J Am Chem Soc", "Angew Chem Int Ed Engl", "ACS Chem Biol"]),
    ]
    static var all: [String] { groups.flatMap(\.journals) }
}

// MARK: - People

/// One author of a paper, as structured as the source allows.
struct AuthorName: Codable, Hashable {
    var given: String           // "Navdeep S" (may be just initials)
    var family: String          // "Chandel"
    var initials: String? = nil // "VK" (Europe PMC)
    var orcid: String? = nil    // "0000-0001-9924-642X"

    /// From a plain "Given Family" string (older cached papers).
    init(fullName: String) {
        var parts = fullName.split(separator: " ").map(String.init)
        family = parts.popLast() ?? ""
        given = parts.joined(separator: " ")
    }

    init(given: String, family: String, initials: String? = nil, orcid: String? = nil) {
        self.given = given; self.family = family; self.initials = initials; self.orcid = orcid
    }
}

/// A researcher to follow (e.g. a lab head). Matched only by ORCID iD when one is set,
/// otherwise by surname plus first name (or initials).
struct Person: Codable, Identifiable, Hashable {
    var id = UUID()
    var lastName: String
    var firstName: String = ""      // optional; more precise than initials
    var initials: String = ""       // optional, e.g. "VK"
    var affiliation: String = ""    // optional word used to narrow the PubMed search, e.g. "Broad"
    var orcid: String? = nil
    var orcidInstitution: String? = nil

    var displayName: String {
        let first = firstName.isEmpty ? initials : firstName
        return first.isEmpty ? lastName : "\(first) \(lastName)"
    }

    /// Lowercase ASCII letters only: "Gómez-Banoy" → "gomezbanoy", "V. K." → "vk".
    static func norm(_ s: String) -> String {
        s.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: Locale(identifier: "en_US_POSIX"))
            .lowercased().filter { $0.isASCII && $0.isLetter }
    }

    private static func initials(of given: String) -> String {
        given.split(whereSeparator: { $0 == " " || $0 == "-" || $0 == "." })
            .compactMap { $0.first.map { String($0) } }.joined()
    }

    func matches(_ a: AuthorName) -> Bool {
        // Someone with an ORCID iD is matched only by it: an author without an iD on the paper could
        // be a namesake, so a matching name alone isn't enough.
        if let mine = orcid {
            guard let theirs = a.orcid else { return false }
            return Self.normOrcid(mine) == Self.normOrcid(theirs)
        }
        guard Self.norm(a.family) == Self.norm(lastName), !lastName.isEmpty else { return false }
        let givenTokens = a.given.split(whereSeparator: { $0 == " " || $0 == "." }).map(String.init)
        let authorInitials = Self.norm(a.initials ?? Self.initials(of: a.given))
        if !firstName.isEmpty {
            let wanted = Self.norm(firstName.split(separator: " ").first.map(String.init) ?? firstName)
            let theirFirst = Self.norm(givenTokens.first ?? "")
            if theirFirst.count > 1 { return theirFirst == wanted }       // full first name on the paper
            return !theirFirst.isEmpty && wanted.hasPrefix(theirFirst)    // paper only gives an initial
        }
        if !initials.isEmpty { return authorInitials.hasPrefix(Self.norm(initials)) }
        return true   // surname only
    }

    static func normOrcid(_ s: String) -> String {
        s.uppercased().filter { $0.isNumber || $0 == "X" }
    }

    /// Accepts "0000-0001-9924-642X", "0000000199246 42X" or an orcid.org link; returns the dashed
    /// form if it's a well-formed iD with a correct check digit (ISO 7064 11,2), otherwise nil.
    static func validOrcid(_ input: String) -> String? {
        let digits = Array(normOrcid(input.replacingOccurrences(of: "orcid.org", with: "")))
        guard digits.count == 16, digits.dropLast().allSatisfy(\.isNumber) else { return nil }
        var total = 0
        for d in digits.dropLast() { total = (total + Int(String(d))!) * 2 }
        let result = (12 - total % 11) % 11
        let check: Character = result == 10 ? "X" : Character(String(result))
        guard digits.last == check else { return nil }
        let s = String(digits)
        return [0, 4, 8, 12].map { i in String(s[s.index(s.startIndex, offsetBy: i)..<s.index(s.startIndex, offsetBy: i + 4)]) }
            .joined(separator: "-")
    }

    /// PubMed query for this person (any journal): full name with a wildcard for middle initials,
    /// or surname + initials; narrowed by affiliation if given; or their ORCID iD.
    var pubmedQuery: String {
        let last = lastName.replacingOccurrences(of: "\"", with: "")
        var name: String
        if !firstName.isEmpty {
            name = "\(last), \(firstName.replacingOccurrences(of: "\"", with: ""))*[fau]"
        } else if !initials.isEmpty {
            name = "\"\(last) \(Self.norm(initials).uppercased())\"[au]"
        } else {
            name = "\"\(last)\"[au]"
        }
        if !affiliation.isEmpty { name = "(\(name) AND \"\(affiliation)\"[ad])" }
        if let orcid { return "\(orcid)[auid]" }   // ORCID only, so namesakes aren't fetched
        return name
    }
}

/// A user-defined keyword group, e.g. "Mitochondria": mitochondri*, mtDNA.
struct TopicGroup: Codable, Identifiable, Hashable {
    var id = UUID()
    var name: String
    var keywords: String    // comma-separated; a trailing * matches any word ending
    var includePubMed: Bool? = nil   // nil (older saved topics) counts as on

    var includeBioRxiv: Bool? = nil  // nil counts as on
    var includeArXiv: Bool? = nil    // nil counts as on
    var includeMedRxiv: Bool? = nil  // nil counts as on
    /// PubMed only in the journals of Settings → PubMed (on), or in every journal (off). nil counts as on.
    var restrictPubMed: Bool? = nil
    var usesPubMed: Bool { includePubMed ?? true }
    var usesBioRxiv: Bool { includeBioRxiv ?? true }
    var usesArXiv: Bool { includeArXiv ?? true }
    var usesMedRxiv: Bool { includeMedRxiv ?? true }
    var restrictsPubMed: Bool { restrictPubMed ?? true }
    /// Settable forms of the two switches (for the Filters tab).
    var usesPubMedSetting: Bool { get { usesPubMed } set { includePubMed = newValue } }
    var usesBioRxivSetting: Bool { get { usesBioRxiv } set { includeBioRxiv = newValue } }
    var usesArXivSetting: Bool { get { usesArXiv } set { includeArXiv = newValue } }
    var usesMedRxivSetting: Bool { get { usesMedRxiv } set { includeMedRxiv = newValue } }
    var restrictsPubMedSetting: Bool { get { restrictsPubMed } set { restrictPubMed = newValue } }

    var terms: [String] {
        keywords.split(whereSeparator: { $0 == "," || $0.isNewline }).map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
    }

    /// Case-insensitive match at the start of a word; "mitochondri*" also matches "mitochondrial".
    func matches(_ text: String) -> Bool {
        terms.contains { term in
            let wildcard = term.hasSuffix("*")
            let word = NSRegularExpression.escapedPattern(for: wildcard ? String(term.dropLast()) : term)
            let pattern = "\\b" + word + (wildcard ? "" : "\\b")
            return text.range(of: pattern, options: [.regularExpression, .caseInsensitive]) != nil
        }
    }
}
