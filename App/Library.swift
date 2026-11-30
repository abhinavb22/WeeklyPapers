import Foundation
import Observation
import WebKit
import WidgetKit

enum DownloadStatus: Equatable {
    case downloading
    case failed(String)
    case needsSignIn
}

/// Saved between launches so the app opens instantly and works offline.
private struct Cache: Codable {
    var issues: [JournalID: Issue] = [:]
    var details: [String: ArticleDetail] = [:]  // Springer Nature API, keyed by paper id
    var fieldMembers: [Field: Set<String>] = [:]
    var aiSummaries: [String: String] = [:]
    var openAlex: [String: OpenAlexInfo] = [:]  // keyed by paper id
    var pubmed: [UUID: [Paper]] = [:]           // topic id → this week's PubMed papers
    var peoplePapers: [Paper] = []              // followed people's PubMed papers (People range in Settings)
    var biorxiv: [UUID: [Paper]]? = nil         // topic id → this week's bioRxiv preprints (optional: older caches lack it)
}

/// The app's central state: each journal's current issue, filters, downloads and widget snapshot.
@Observable @MainActor
final class Library {
    let settings = AppSettings()

    private(set) var issues: [JournalID: Issue] = [:]
    private(set) var details: [String: ArticleDetail] = [:]
    private(set) var fieldMembers: [Field: Set<String>] = [:]
    private(set) var aiSummaries: [String: String] = [:]
    private(set) var openAlex: [String: OpenAlexInfo] = [:]
    /// This week's PubMed papers for each topic (from the chosen journals).
    private(set) var pubmed: [UUID: [Paper]] = [:]
    private(set) var pubmedError: String?
    /// This week's bioRxiv preprints for each topic.
    private(set) var biorxiv: [UUID: [Paper]] = [:]
    private(set) var biorxivError: String?
    /// Followed people's PubMed papers (as far back as Settings → People says, verified against the author lists).
    private(set) var peoplePapers: [Paper] = [] { didSet { personMatches = [:] } }

    // Match caches. Matching names and keywords is slow, and views ask for it on every redraw,
    // so each answer is worked out once and kept in memory (a few tens of KB; nothing on disk).
    /// Paper id → followed people among its authors. Cleared when the people list or People's papers change.
    @ObservationIgnored private var personMatches: [String: [Person]] = [:]
    @ObservationIgnored private var personMatchesFor: [Person] = []
    /// Hash of (topic keywords, paper text) → match. Any change to either gives a new key.
    @ObservationIgnored private var topicMatches: [Int: Bool] = [:]
    private(set) var peopleError: String?
    private(set) var status: [String: DownloadStatus] = [:]
    /// Cell full issues: paper id → PDF in the temporary Full issues folder, and the saved bundles.
    var fullIssueFiles: [String: URL] = [:]
    var fullIssueBundles: [FullIssueBundle] = []
    /// While set, the app is watching Downloads for the full issue the user just asked for.
    var fullIssueWatchUntil: Date?
    var fullIssueWatchTask: Task<Void, Never>?
    /// Collections: papers you marked for your personal collection (any week), by id. Saved ⊂ Collections.
    var collected: [String: Paper] = [:] { didSet { indexCollected() } }
    /// Collections by PMID and by DOI (lowercased) → paper id, so the same paper found another way
    /// (an import, a PubMed result, a journal issue) is recognised and never added twice.
    @ObservationIgnored var collectedByPMID: [String: String] = [:]
    @ObservationIgnored var collectedByDOI: [String: String] = [:]
    @ObservationIgnored var pmidLookupTried: Set<String> = []
    /// Imports page: the last PubMed search's results and state.
    var importResults: [Paper] = []
    /// …and the bioRxiv preprints found by the same search.
    var importPreprints: [Paper] = []
    /// Imports: a one-off message (e.g. a hand-added paper was already in Collections).
    var importNote: String?
    /// Imports: arXiv preprints from the same search.
    var importArxiv: [Paper] = []
    var importSearching = false
    var importError: String?
    var importSearched = false
    /// My reading list (shared with the reading-list widget).
    var readingList: [ReadingItem] = []
    /// Imports page: PDFs you dropped and whether each was identified.
    var pdfImports: [PDFImportItem] = []
    /// Manual labels on collected papers (mirrored as alias folders in files/ for saved ones).
    var labels: [String] = []
    /// Label → paper ids.
    var labelMembers: [String: Set<String>] = [:]
    /// Papers marked "?" (come back later): kept in their journal/topic lists, even after the issue changes.
    var laterPapers: [String: Paper] = [:]
    /// Papers dismissed with ✕: dimmed and moved to the bottom of journal/topic lists, left out of the widget.
    var dismissedIDs: Set<String> = []
    /// Papers skipped by the field filters that you brought back with ↩.
    var restoredIDs: Set<String> = []
    /// Collections: papers you removed with ✕ → when. They wait, dimmed, at the bottom for a week, then go.
    var collectionRemovals: [String: Date] = [:]

    private(set) var isRefreshing = false
    private(set) var lastError: String?
    /// Problem loading abstracts (no key, bad key, daily limit). The issue list still works.
    private(set) var abstractsError: String?
    private(set) var autoDownloadNote: String?
    private(set) var isSummarizing = false

    private var accessedFolder: URL?
    private var autoDownloadTask: Task<Void, Never>?

    /// Keeps the school sign-in across launches (cookies in the Keychain, never a password).
    let session = SessionKeeper()
    /// When the school session was last saved; nil when there's none.
    private(set) var sessionSavedAt: Date?

    init() {
        session.onSavedAtChange = { [weak self] date in self?.sessionSavedAt = date }
        loadCache()
        startFolderAccess()
        migrateOldFullIssues()
        cleanUpFullIssues()
        cleanUpTmp()
        loadTriage()
        migrateSavedOutOfFiles()
        loadCollection()
        indexCollected()
        loadReadingList()
        refreshLabels()
    }

    // MARK: - Journals and papers

    var enabledJournals: [JournalID] { JournalID.issueJournals.filter { settings.enabledJournals.contains($0) } }

    /// Every item in the current issues of the enabled journals.
    var papers: [Paper] { enabledJournals.flatMap { issues[$0]?.papers ?? [] } }

    var hasIssues: Bool { enabledJournals.contains { issues[$0] != nil } }

    func issue(of p: Paper) -> Issue? { issues[p.journal] }

    func paper(id: String) -> Paper? {
        for j in JournalID.issueJournals { if let p = issues[j]?.papers.first(where: { $0.id == id }) { return p } }
        for list in pubmed.values { if let p = list.first(where: { $0.id == id }) { return p } }
        for list in biorxiv.values { if let p = list.first(where: { $0.id == id }) { return p } }
        if let p = peoplePapers.first(where: { $0.id == id }) { return p }
        return collected[id] ?? laterPapers[id] ?? importResults.first { $0.id == id } ?? importPreprints.first { $0.id == id } ?? importArxiv.first { $0.id == id }
            ?? pdfImports.lazy.compactMap(\.paper).first { $0.id == id }
    }

    // MARK: - People

    /// The followed people among a paper's authors.
    func matchedPeople(_ p: Paper) -> [Person] {
        let people = settings.people
        guard !people.isEmpty else { return [] }
        if personMatchesFor != people { personMatches = [:]; personMatchesFor = people }
        if let known = personMatches[p.id] { return known }
        let authors = p.authorDetails ?? p.authors.map { AuthorName(fullName: $0) }
        let found = people.filter { person in authors.contains { person.matches($0) } }
        personMatches[p.id] = found
        return found
    }

    /// People's PubMed papers that still match someone (removing a person hides theirs right away).
    var visiblePeoplePapers: [Paper] { peoplePapers.filter { !matchedPeople($0).isEmpty } }

    /// People's papers from the last 30 days: the only ones that show in Weekly (and its PubMed row).
    var recentPeoplePapers: [Paper] {
        let iso = Self.isoDay(Calendar.current.date(byAdding: .day, value: -30, to: .now)!)
        return visiblePeoplePapers.filter { $0.date >= iso }
    }

    private static let isoFormatter: DateFormatter = {
        let f = DateFormatter(); f.locale = Locale(identifier: "en_US_POSIX"); f.dateFormat = "yyyy-MM-dd"; return f
    }()
    static func isoDay(_ d: Date) -> String { isoFormatter.string(from: d) }

    /// Everything under People: this week's Nature/Science/Cell papers by them, then their PubMed papers.
    var allPeoplePapers: [Paper] {
        guard !settings.people.isEmpty else { return [] }
        let fromIssues = papers.filter { !matchedPeople($0).isEmpty }
        let known = Set(fromIssues.map { $0.doi.lowercased() })
        return fromIssues + visiblePeoplePapers.filter { !known.contains($0.doi.lowercased()) }
    }

    /// PubMed search for every followed person (any journal unless limited), keeping only papers where
    /// one of the authors really matches (name rules / ORCID).
    /// `full`: the whole People range (when people or People settings change). Otherwise (the weekly
    /// Sunday check) only papers added since the last check are fetched and added to the list.
    func loadPeople(full: Bool = true) async {
        let people = settings.people
        guard !people.isEmpty else { peoplePapers = []; peopleError = nil; return }
        let window = full || peoplePapers.isEmpty ? nil : UpdateSchedule.sinceLastPeopleFetch()
        do {
            let client = PubMedClient()
            let journals = settings.peopleChosenJournalsOnly ? settings.activePubmedJournals : nil
            let ids = window == nil
                ? try await client.searchPeople(people, journals: journals, days: settings.peopleRange.days)
                : try await client.searchPeople(people, journals: journals, days: nil, window: window)
            // Only fetch details for papers not already in the list.
            let known = window == nil ? Set<String>() : Set(peoplePapers.compactMap(\.pmid))
            let found = try await client.details(pmids: ids.filter { !known.contains($0) })
            let matched = found.filter { !matchedPeople($0).isEmpty }
            var merged = window == nil ? matched : peoplePapers + matched
            var seen = Set<String>()
            merged = merged.filter { seen.insert($0.id).inserted }
            if let days = settings.peopleRange.days {
                let oldest = Self.isoDay(Calendar.current.date(byAdding: .day, value: -days, to: .now)!)
                merged = merged.filter { $0.date >= oldest }
            }
            peoplePapers = merged.sorted { $0.date > $1.date }
            peopleError = nil
            UpdateSchedule.markFetched(UpdateSchedule.people)
        } catch {
            UpdateSchedule.markAttempted(UpdateSchedule.people)
            peopleError = peoplePapers.isEmpty
                ? "Couldn't update People: \(error.localizedDescription) Try Refresh in a minute."
                : "PubMed is busy right now, so People shows the last results. Try Refresh in a minute."
        }
        saveCache()
    }

    /// "2026-11-25" → "25 Nov 2026".
    static func shortDate(_ iso: String) -> String? {
        let f = DateFormatter(); f.locale = Locale(identifier: "en_US_POSIX"); f.dateFormat = "yyyy-MM-dd"
        guard let d = f.date(from: iso) else { return nil }
        f.locale = Locale(identifier: "en_GB"); f.dateFormat = "d MMM yyyy"
        return f.string(from: d)
    }

    // MARK: - PubMed (topic views only)

    /// A topic's PubMed papers, unless PubMed is off globally or for this topic.
    func pubmedPapers(for topic: TopicGroup) -> [Paper] {
        guard settings.pubmedEnabled, topic.usesPubMed else { return [] }
        return pubmed[topic.id] ?? []
    }

    /// Every PubMed paper currently shown (all topics), without duplicates.
    var allPubmedPapers: [Paper] {
        var seen = Set<String>()
        return (settings.topics.flatMap { pubmedPapers(for: $0) } + recentPeoplePapers).filter { seen.insert($0.id).inserted }
    }

    // MARK: - bioRxiv (Weekly ▸ bioRxiv)

    /// A topic's bioRxiv preprints, unless bioRxiv is off globally or for this topic.
    func biorxivPapers(for topic: TopicGroup) -> [Paper] {
        guard settings.biorxivEnabled, topic.usesBioRxiv else { return [] }
        return biorxiv[topic.id] ?? []
    }

    /// Every bioRxiv preprint shown (all topics), newest first, without duplicates.
    var allBioRxivPapers: [Paper] {
        var seen = Set<String>()
        return settings.topics.flatMap { biorxivPapers(for: $0) }.filter { seen.insert($0.id).inserted }.sorted { $0.date > $1.date }
    }

    /// Searches bioRxiv (via Europe PMC) for each topic's keywords, posted last week (Sunday–Saturday).
    /// Results are also checked with the app's own keyword matching, like everywhere else.
    func loadBioRxiv() async {
        guard settings.biorxivEnabled else { biorxivError = nil; return }
        let client = PubMedClient()
        let week = UpdateSchedule.lastWeek()
        var failures: [String] = []
        for topic in settings.topics where topic.usesBioRxiv {
            do {
                let found = try await client.searchBioRxiv(keywords: topic.terms, window: week)
                biorxiv[topic.id] = found.filter { matches(topic, $0) }
            } catch {
                failures.append(topic.name)
            }
        }
        let ids = Set(settings.topics.map(\.id))
        biorxiv = biorxiv.filter { ids.contains($0.key) }
        biorxivError = failures.isEmpty ? nil : "Couldn't update bioRxiv for " + failures.joined(separator: ", ") + "."
        failures.isEmpty ? UpdateSchedule.markFetched(JournalID.biorxiv.rawValue) : UpdateSchedule.markAttempted(JournalID.biorxiv.rawValue)
        saveCache()
    }

    /// Searches PubMed for each topic's keywords in the chosen journals, added last week (Sunday–Saturday).
    /// Papers already in this week's Nature/Science/Cell issues are left out.
    func loadPubMed() async {
        guard settings.pubmedEnabled else { pubmedError = nil; return }
        let journals = settings.activePubmedJournals
        let issueDOIs = Set(papers.map { $0.doi.lowercased() })
        let client = PubMedClient()
        let week = UpdateSchedule.lastWeek()
        var failures: [String] = []
        for topic in settings.topics where topic.usesPubMed && !topic.terms.isEmpty {
            do {
                let ids = try await client.search(keywords: topic.terms, journals: journals, window: week)
                let found = try await client.details(pmids: ids)
                pubmed[topic.id] = found
                    .filter { !issueDOIs.contains($0.doi.lowercased()) }
                    .sorted { $0.date > $1.date }
            } catch {
                failures.append("\(topic.name) (\(error.localizedDescription))")
            }
        }
        // Forget topics that were deleted.
        let ids = Set(settings.topics.map(\.id))
        pubmed = pubmed.filter { ids.contains($0.key) }
        pubmedError = failures.isEmpty ? nil : "Couldn't update PubMed for " + failures.joined(separator: ", ") + "."
        failures.isEmpty ? UpdateSchedule.markFetched(JournalID.pubmed.rawValue) : UpdateSchedule.markAttempted(JournalID.pubmed.rawValue)
        saveCache()
    }

    // MARK: - Refresh

    /// When the last full refresh finished (shown as "Last checked…", and used to skip refreshing at launch).
    var lastRefresh: Date? {
        get { UserDefaults.standard.object(forKey: "lastRefresh") as? Date }
        set { UserDefaults.standard.set(newValue, forKey: "lastRefresh") }
    }

    /// At launch and every 15 minutes while the app is open: fetch only the sources whose scheduled
    /// slot has passed (see UpdateSchedule). Otherwise nothing goes online.
    func refreshDue() async {
        await refresh(force: false)
    }

    /// `force` (the Refresh button): check every journal now, plus anything due. PubMed and bioRxiv
    /// always cover last week; People only adds papers since its last check.
    func refresh(force: Bool = true) async {
        guard !isRefreshing else { return }
        let due = { (key: String) in force || UpdateSchedule.isDue(key) }
        let journals = enabledJournals.filter { issues[$0] == nil || due($0.rawValue) }
        let doPubMed = settings.pubmedEnabled && (pubmed.isEmpty || UpdateSchedule.isDue(JournalID.pubmed.rawValue))
        let doBioRxiv = settings.biorxivEnabled && (biorxiv.isEmpty || UpdateSchedule.isDue(JournalID.biorxiv.rawValue))
        let doPeople = !settings.people.isEmpty && (peoplePapers.isEmpty || UpdateSchedule.isDue(UpdateSchedule.people))
        guard !journals.isEmpty || doPubMed || doBioRxiv || doPeople else {
            publishWidget()
            startAutoDownloads()
            await generateAISummariesIfNeeded()
            return
        }

        isRefreshing = true
        lastError = nil
        defer { isRefreshing = false }

        // Each due journal's issue from Crossref (+ its TOC feed), in parallel. A failure keeps the cached issue.
        var failures: [String] = []
        await withTaskGroup(of: (JournalID, Issue?, String?).self) { group in
            for j in journals {
                group.addTask {
                    do { return (j, try await CrossrefClient(journal: j).fetchCurrentIssue(), nil) }
                    catch { return (j, nil, error.localizedDescription) }
                }
            }
            for await (j, issue, error) in group {
                if let issue { issues[j] = issue; UpdateSchedule.markFetched(j.rawValue) }
                if let error { failures.append("\(j.name) (\(error))"); UpdateSchedule.markAttempted(j.rawValue) }
            }
        }
        if !failures.isEmpty { lastError = "Couldn't update " + failures.joined(separator: ", ") + ". Showing the last issue; it will try again within the hour." }
        saveCache()
        publishWidget()

        // Match any saved Cell full issue against the (possibly new) issue. (Nothing is taken from
        // Downloads here — only while a "Get full issue" watch is running.)
        cleanUpFullIssues()
        cleanUpTmp()

        // Nature abstracts from the Springer Nature API (~3 requests per issue).
        await loadAbstracts()

        // Sunday: last week's PubMed and bioRxiv papers for each topic, and new papers by followed people.
        if doPubMed { await loadPubMed() }
        if doBioRxiv { await loadBioRxiv() }
        if doPeople { await loadPeople(full: peoplePapers.isEmpty) }

        // Types, subject areas and open abstracts from OpenAlex (it can lag a few days, so retry gaps).
        let missing = (papers + allPubmedPapers).filter { openAlex[$0.id]?.type == nil || openAlex[$0.id]?.fields.isEmpty == true }
        if !missing.isEmpty, let info = try? await OpenAlexClient().fetchInfo(dois: missing.map(\.doi)) {
            for p in missing { if let i = info[p.doi.lowercased()] { openAlex[p.id] = i } }
        }

        // Field membership from Nature's subject RSS feeds.
        if enabledJournals.contains(.nature) {
            await withTaskGroup(of: (Field, Set<String>?).self) { group in
                for field in Field.allCases {
                    group.addTask { (field, try? await FieldFeeds.members(of: field)) }
                }
                for await (field, ids) in group {
                    if let ids { fieldMembers[field, default: []].formUnion(ids) }
                }
            }
        }

        adoptSavedFromCurrent()
        refreshLabels()
        pruneDismissed()
        Task { await backfillPMIDs() }   // PMIDs for collected papers, for duplicate checks
        purgeExpiredRemovals()
        saveCache()
        publishWidget()
        startAutoDownloads()
        lastRefresh = .now
        await generateAISummariesIfNeeded()
    }

    /// Fetches missing Nature abstracts. Called on refresh and when the API key changes.
    func loadAbstracts() async {
        let nature = papers.filter { $0.journal == .nature }
        guard !nature.isEmpty else { abstractsError = nil; return }
        let key = settings.springerKey.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !key.isEmpty else {
            abstractsError = "Add a free Springer Nature API key in Settings → Data to see Nature abstracts and AI summaries."
            return
        }
        let missing = nature.filter { details[$0.id] == nil }
        guard !missing.isEmpty else { abstractsError = nil; return }
        do {
            let found = try await SpringerClient(apiKey: key).fetchDetails(dois: missing.map(\.doi))
            for p in missing {
                if let d = found[p.doi.lowercased()] { details[p.id] = d }
            }
            abstractsError = nil
            saveCache()
            publishWidget()
        } catch {
            abstractsError = error.localizedDescription
        }
    }

    /// The journal's own label when known (e.g. "Research Article", "In Depth"), otherwise our category.
    func typeLabel(_ p: Paper) -> String {
        if p.journal == .pubmed { return contentType(p).singular }   // PubMed's own types read like "Journal Article"
        if let t = details[p.id]?.articleType, !t.isEmpty { return t }
        if let t = p.feedType, !t.isEmpty { return t }
        return contentType(p).singular
    }

    /// News, research article, review or other.
    func contentType(_ p: Paper) -> ContentType {
        ContentType.classify(p, springerType: details[p.id]?.articleType, openAlexType: openAlex[p.id]?.type)
    }

    /// Best available abstract: Springer Nature API, Crossref, then OpenAlex.
    func abstract(_ p: Paper) -> String {
        if let a = details[p.id]?.abstract, !a.isEmpty { return a }
        if let a = p.crossrefAbstract, !a.isEmpty { return a }
        return openAlex[p.id]?.abstract ?? ""
    }

    // MARK: - Filtering

    func detail(_ p: Paper) -> ArticleDetail? { details[p.id] }

    func fields(of p: Paper) -> [Field] {
        let fromOpenAlex = openAlex[p.id]?.fields ?? []
        return Field.allCases.filter { fieldMembers[$0]?.contains(p.id) == true || fromOpenAlex.contains($0) }
    }

    /// A paper is filtered out when every field it belongs to is excluded.
    /// Papers with no known field are always kept.
    func passesFieldFilter(_ p: Paper) -> Bool {
        let f = fields(of: p)
        guard !f.isEmpty, !settings.excludedFields.isEmpty else { return true }
        return !f.allSatisfy { settings.excludedFields.contains($0) }
    }

    func searchableText(_ p: Paper) -> String {
        [p.title, abstract(p), p.feedSummary ?? "", (details[p.id]?.keywords ?? []).joined(separator: " ")].joined(separator: " ")
    }

    func matches(_ topic: TopicGroup, _ p: Paper) -> Bool {
        let text = searchableText(p)
        var h = Hasher(); h.combine(topic.keywords); h.combine(text)
        let key = h.finalize()
        if let known = topicMatches[key] { return known }
        let result = topic.matches(text)
        if topicMatches.count > 20_000 { topicMatches = [:] }   // keep it bounded
        topicMatches[key] = result
        return result
    }

    func topics(matching p: Paper) -> [TopicGroup] { settings.topics.filter { matches($0, p) } }

    /// True when the paper is wanted by a selection: everything this week that passes the field
    /// filter, or any paper matching at least one of the selected topics.
    func inScope(_ selection: PaperSelection, _ p: Paper) -> Bool {
        if selection.allThisWeek { return passesFieldFilter(p) }
        if selection.people == true, !matchedPeople(p).isEmpty { return true }
        return settings.topics(in: selection).contains { matches($0, p) }
    }

    // MARK: - Summaries

    func summary(for p: Paper) -> (text: String, isAI: Bool) {
        if settings.summarySource == .ai, let ai = aiSummaries[p.id] { return (ai, true) }
        // Cell's feed has a short editor-written summary; it reads better than a full abstract.
        if p.journal == .cell, let s = p.feedSummary, !s.isEmpty { return (s, false) }
        let a = abstract(p)
        return (a.isEmpty ? (p.feedSummary ?? "") : a, false)
    }

    func generateAISummariesIfNeeded() async {
        guard settings.summarySource == .ai, Summarizer.isAvailable, !isSummarizing, hasIssues else { return }
        isSummarizing = true
        defer { isSummarizing = false }
        // Widget papers first, then the rest of the issue.
        let all = papers
        let ordered = widgetPapers() + all.filter { !inScope(settings.widgetSelection, $0) }
        var sinceSave = 0
        for p in ordered where aiSummaries[p.id] == nil {
            guard settings.summarySource == .ai else { break }
            let a = abstract(p)
            let source = a.isEmpty ? (p.feedSummary ?? "") : a
            guard !source.isEmpty else { continue }
            if let text = try? await Summarizer.summarize(title: p.title, text: source) {
                aiSummaries[p.id] = text
                sinceSave += 1
                if sinceSave >= 5 { sinceSave = 0; saveCache(); publishWidget() }
            }
        }
        saveCache()
        publishWidget()
    }

    // MARK: - Widget

    func widgetPapers() -> [Paper] {
        // News only: research articles, reviews and everything else are left out of the widget.
        // PubMed papers are included only when the widget shows specific topics.
        var list = papers.filter { inScope(settings.widgetSelection, $0) }
        if !settings.widgetSelection.allThisWeek {
            let known = Set(list.map(\.id))
            var extra = settings.topics(in: settings.widgetSelection).flatMap { pubmedPapers(for: $0) }
            extra += settings.topics(in: settings.widgetSelection).flatMap { biorxivPapers(for: $0) }
            if settings.widgetSelection.people == true { extra += recentPeoplePapers }
            var seen = known
            list += extra.filter { seen.insert($0.id).inserted }
        }
        list = list.filter { !isDismissed($0) }
        return list.filter { contentType($0) == .news }
    }

    func publishWidget() {
        guard hasIssues else { return }
        let cards = widgetPapers().map { p -> WidgetPaper in
            let s = summary(for: p)
            return WidgetPaper(id: p.id, title: p.title, typeLabel: typeLabel(p), summary: s.text, isAISummary: s.isAI,
                               journal: p.displayJournal, issueDate: issue(of: p)?.shortDate ?? Self.shortDate(p.date))
        }
        let current = enabledJournals.compactMap { issues[$0] }
        let snap = WidgetSnapshot(journal: current.count == 1 ? current[0].journal.name : "Weekly Papers",
                                  issueLabel: current.map(\.journal.name).joined(separator: " · "),
                                  issueDate: current.map(\.shortDate).max() ?? "",
                                  sourceLabel: settings.label(for: settings.widgetSelection),
                                  papers: cards, updated: .now)
        try? snap.save()
        WidgetCenter.shared.reloadAllTimelines()
    }

    // MARK: - Save to folder: saved/, files/ and tmp/

    /// The folder chosen in Settings ("Save to"). It holds:
    /// - saved/ — papers the user saved with "Save file" (kept), named "LastName_year_journal_title.pdf"
    /// - files/ — label subfolders only, each holding Finder aliases to PDFs in saved/
    /// - tmp/   — PDFs fetched for reading (Nature auto-downloads, Science/Cell PDFs picked up from
    ///            the browser) and Cell full issues; anything older than 30 days is deleted.
    var downloadFolder: URL {
        if let accessedFolder { return accessedFolder }
        let downloads = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first!
        return downloads.appendingPathComponent("Weekly Papers", isDirectory: true)
    }

    var savedFolder: URL { downloadFolder.appendingPathComponent("saved", isDirectory: true) }
    var filesFolder: URL { downloadFolder.appendingPathComponent("files", isDirectory: true) }
    var tmpFolder: URL { downloadFolder.appendingPathComponent("tmp", isDirectory: true) }
    static let tmpRetention: TimeInterval = 30 * 86400

    func setDownloadFolder(_ url: URL) {
        settings.folderBookmark = try? url.bookmarkData(options: .withSecurityScope, includingResourceValuesForKeys: nil, relativeTo: nil)
        accessedFolder?.stopAccessingSecurityScopedResource()
        accessedFolder = nil
        startFolderAccess()
        refreshFullIssueIndex()
        migrateSavedOutOfFiles()
        refreshLabels()
    }

    private func startFolderAccess() {
        guard let data = settings.folderBookmark else { return }
        var stale = false
        guard let url = try? URL(resolvingBookmarkData: data, options: .withSecurityScope, relativeTo: nil, bookmarkDataIsStale: &stale),
              url.startAccessingSecurityScopedResource() else { return }
        accessedFolder = url
        if stale { settings.folderBookmark = try? url.bookmarkData(options: .withSecurityScope, includingResourceValuesForKeys: nil, relativeTo: nil) }
    }

    // MARK: - Saved files and tmp copies

    /// The paper's PDF in saved/, if the user saved it.
    func savedFile(for p: Paper) -> URL? {
        let url = savedFolder.appendingPathComponent(p.suggestedFileName)
        return FileManager.default.fileExists(atPath: url.path) ? url : nil
    }

    func isSaved(_ p: Paper) -> Bool { savedFile(for: p) != nil }

    /// Where the paper's fetched PDF lives in tmp/ (whether or not it exists yet).
    func tmpFile(for p: Paper) -> URL {
        let issueFolder = issue(of: p)?.folderName ?? (p.journal == .pubmed ? "PubMed" : "\(p.journal.name) — other")
        return tmpFolder.appendingPathComponent(issueFolder, isDirectory: true).appendingPathComponent(p.suggestedFileName)
    }

    /// Any copy of the paper's PDF the app already has: saved, fetched into tmp, or in a Cell full issue.
    func readableFile(for p: Paper) -> URL? {
        if let saved = savedFile(for: p) { return saved }
        let tmp = tmpFile(for: p)
        if FileManager.default.fileExists(atPath: tmp.path) { return tmp }
        return fullIssueFile(for: p)
    }

    func isOpenAccess(_ p: Paper) -> Bool { p.isOpenAccess }

    /// The URL to request a paper's PDF from: direct for open access, through the library proxy otherwise.
    func pdfRequestURL(for p: Paper) -> URL {
        isOpenAccess(p) || p.journal == .arxiv ? p.pdfURL : settings.proxied(p.pdfURL)   // arXiv is free: no proxy
    }

    func cookies() async -> [HTTPCookie] {
        await session.restoreTask?.value   // make sure a saved sign-in is back first
        return await WKWebsiteDataStore.default().httpCookieStore.allCookies()
    }

    /// Clears the saved school session and the built-in browser's data.
    func forgetSession() async {
        await session.forget()
        status = status.filter { $0.value != .needsSignIn }
    }

    /// Fetches a PDF into tmp/ for reading (or returns the copy the app already has).
    func fetchForReading(_ p: Paper) async throws -> URL {
        if let existing = readableFile(for: p) { return existing }
        let dest = tmpFile(for: p)
        try await PDFFetcher.download(from: pdfRequestURL(for: p), cookies: await cookies(), to: dest)
        return dest
    }

    /// Background fetch into tmp/ (automatic open-access downloads, or "Save file" from the list).
    func fetchToTmp(_ p: Paper) async {
        guard readableFile(for: p) == nil, status[p.id] != .downloading else { return }
        status[p.id] = .downloading
        do {
            _ = try await fetchForReading(p)
            status[p.id] = nil
        } catch SourceError.notPDF {
            status[p.id] = .needsSignIn
        } catch {
            status[p.id] = .failed(error.localizedDescription)
        }
    }

    /// "Save file": copies the paper's PDF into saved/ as "LastName_year_journal_title.pdf".
    /// Uses the copy the app already has; Nature papers are fetched first if needed.
    @discardableResult
    func saveFile(_ p: Paper) async -> URL? {
        if let saved = savedFile(for: p) { return saved }
        if readableFile(for: p) == nil, p.journal.allowsBackgroundDownload { await fetchToTmp(p) }
        guard let source = readableFile(for: p) else { return nil }
        do {
            let dest = savedFolder.appendingPathComponent(p.suggestedFileName)
            try FileManager.default.createDirectory(at: savedFolder, withIntermediateDirectories: true)
            try FileManager.default.copyItem(at: source, to: dest)
            status[p.id] = nil
            didSave(p)
            return dest
        } catch {
            status[p.id] = .failed("Couldn't save: \(error.localizedDescription)")
            return nil
        }
    }

    /// Brings a PDF the user downloaded in their browser into tmp/ (it can then be saved to saved/).
    func importPDF(_ source: URL, for p: Paper) throws -> URL {
        let dest = tmpFile(for: p)
        try FileManager.default.createDirectory(at: dest.deletingLastPathComponent(), withIntermediateDirectories: true)
        if FileManager.default.fileExists(atPath: dest.path) { try FileManager.default.removeItem(at: dest) }
        try FileManager.default.copyItem(at: source, to: dest)
        status[p.id] = nil
        return dest
    }

    /// Deletes tmp/ copies older than 30 days (Cell full issues are handled by their own clean-up).
    func cleanUpTmp() {
        let fm = FileManager.default
        let cutoff = Date.now.addingTimeInterval(-Self.tmpRetention)
        let fullIssues = fullIssuesFolder.standardizedFileURL.path
        for dir in (try? fm.contentsOfDirectory(at: tmpFolder, includingPropertiesForKeys: nil)) ?? [] {
            guard dir.standardizedFileURL.path != fullIssues else { continue }
            for file in (try? fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.creationDateKey])) ?? [] {
                let created = (try? file.resourceValues(forKeys: [.creationDateKey]).creationDate) ?? .now
                if created < cutoff { try? fm.removeItem(at: file) }
            }
            if ((try? fm.contentsOfDirectory(atPath: dir.path)) ?? []).filter({ $0 != ".DS_Store" }).isEmpty {
                try? fm.removeItem(at: dir)
            }
        }
    }

    /// Automatic downloads into tmp/: open-access research papers only (they're Creative Commons
    /// licensed), one at a time. Paywalled papers are only fetched when the user opens or saves them.
    func startAutoDownloads() {
        autoDownloadTask?.cancel()
        guard settings.downloadLevel == .openAccess, hasIssues else { autoDownloadNote = nil; return }
        let wanted = papers.filter { p in
            p.journal.allowsBackgroundDownload && [.research, .review].contains(contentType(p))
                && isOpenAccess(p) && readableFile(for: p) == nil
                && inScope(settings.downloadSelection, p)
        }
        guard !wanted.isEmpty else { autoDownloadNote = nil; return }
        autoDownloadTask = Task { [weak self] in
            for (i, p) in wanted.enumerated() {
                guard let self, !Task.isCancelled else { return }
                self.autoDownloadNote = "Downloading open-access paper \(i + 1) of \(wanted.count)…"
                await self.fetchToTmp(p)
            }
            self?.autoDownloadNote = nil
        }
    }

    // MARK: - Cache

    private var cacheURL: URL {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent("cache-v2.json")   // v2: several journals
    }

    private func loadCache() {
        guard let data = try? Data(contentsOf: cacheURL), let c = try? JSONDecoder().decode(Cache.self, from: data) else { return }
        issues = c.issues; details = c.details; fieldMembers = c.fieldMembers
        aiSummaries = c.aiSummaries; openAlex = c.openAlex; pubmed = c.pubmed; peoplePapers = c.peoplePapers
        biorxiv = c.biorxiv ?? [:]
    }

    func saveCache() {
        let c = Cache(issues: issues, details: details, fieldMembers: fieldMembers, aiSummaries: aiSummaries, openAlex: openAlex, pubmed: pubmed, peoplePapers: peoplePapers, biorxiv: biorxiv)
        try? JSONEncoder().encode(c).write(to: cacheURL, options: .atomic)
    }

    /// After a sign-in, let paywalled papers be tried again.
    func clearSignInFlags() {
        for (id, s) in status where s == .needsSignIn { status[id] = nil }
        autoDownloadNote = nil
    }

    func clearAISummaries() { aiSummaries = [:]; saveCache(); publishWidget() }
}
