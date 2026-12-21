#if os(macOS)
import AppKit
#else
import UIKit
#endif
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
    var arxiv: [UUID: [Paper]]? = nil           // topic id → this week's arXiv preprints (optional: older caches lack it)
    var medrxiv: [UUID: [Paper]]? = nil         // topic id → this week's medRxiv preprints (optional: older caches lack it)
    var peopleLinks: [UUID: Set<String>]? = nil  // person id → paper keys their ORCID search returned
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
    /// This week's medRxiv preprints for each topic.
    private(set) var medrxiv: [UUID: [Paper]] = [:]
    private(set) var medrxivError: String?
    /// This week's arXiv preprints for each topic.
    private(set) var arxiv: [UUID: [Paper]] = [:]
    private(set) var arxivError: String?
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
    /// People with an ORCID iD: the papers their Europe PMC (and OpenAlex) search returned, as
    /// "pmid:…" / "doi:…" keys. Those papers are theirs even when the iD isn't on the author entry.
    private(set) var peopleLinks: [UUID: Set<String>] = [:] { didSet { personMatches = [:] } }
    /// OpenAlex didn't answer during the last People search (Europe PMC papers are still shown).
    private(set) var peopleOpenAlexNote: String?
    /// A People search is running (shown next to People's title).
    private(set) var isLoadingPeople = false
    /// Bumped by each People search; an older search that finishes later doesn't overwrite a newer one.
    @ObservationIgnored private var peopleLoadGeneration = 0
    var status: [String: DownloadStatus] = [:]   // set by Library and its extensions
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
    /// A paper sent from the browser button (weeklypapers://add), while it's looked up and after it's added.
    var browserAdd: BrowserAdd?
    var droppedFiles: DroppedFiles?   // files dropped on a paper, waiting for the user to sort them
    /// Supplementary files by folder name (Papers/<PDF name>_Supplementary/), refreshed by refreshSupplements().
    var supplements: [String: [URL]] = [:]
    /// Manual labels on collected papers (mirrored as alias folders in Collections/ for saved ones).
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
    /// When each paper joined Collections (Collections is listed newest-added first).
    var collectionAdded: [String: Date] = [:]

    private(set) var isRefreshing = false
    private(set) var lastError: String?
    /// Problem loading abstracts (no key, bad key, daily limit). The issue list still works.
    private(set) var abstractsError: String?
    private(set) var autoDownloadNote: String?
    private(set) var isSummarizing = false

    private var accessedFolder: URL?
    // Backup of the app's state in the folder (Backup.swift).
    @ObservationIgnored var backupTask: Task<Void, Never>?
    @ObservationIgnored var backupSuspended = false
    @ObservationIgnored var lastBackupSignature: Data?

    // Syncing with other Macs through the folder (FolderSync.swift). The switch is per Mac.
    var syncEnabled = UserDefaults.standard.bool(forKey: "syncEnabled")
    var syncPeers: [SyncPeer] = []
    var lastSyncAt: Date?
    var syncProblem: String?
    @ObservationIgnored var syncPollTask: Task<Void, Never>?
    @ObservationIgnored var syncDebounce: Task<Void, Never>?
    @ObservationIgnored var syncLedgerCache: SyncLedger?
    @ObservationIgnored var syncPeerCache: [String: (modified: Date, file: SyncDeviceFile)] = [:]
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
        migrateFolderLayout(in: downloadFolder)
        migrateSavedOutOfFiles()
        loadCollection()
        indexCollected()
        loadReadingList()
        refreshLabels()
        refreshSupplements()
        startBackups()
        startSync()
    }

    // MARK: - Journals and papers

    var enabledJournals: [JournalID] { JournalID.issueJournals.filter { settings.enabledJournals.contains($0) } }

    /// Every item in the current issues of the enabled journals.
    var papers: [Paper] { enabledJournals.flatMap { issues[$0]?.papers ?? [] } }

    var hasIssues: Bool { enabledJournals.contains { issues[$0] != nil } }
    /// Journals are ticked but none of their issues has loaded yet. With no journals ticked there's
    /// nothing to wait for: PubMed, bioRxiv, arXiv and People still fill Weekly.
    var awaitingIssues: Bool { !enabledJournals.isEmpty && !hasIssues }

    func issue(of p: Paper) -> Issue? { issues[p.journal] }

    func paper(id: String) -> Paper? {
        for j in JournalID.issueJournals { if let p = issues[j]?.papers.first(where: { $0.id == id }) { return p } }
        for list in pubmed.values { if let p = list.first(where: { $0.id == id }) { return p } }
        for list in biorxiv.values { if let p = list.first(where: { $0.id == id }) { return p } }
        for list in medrxiv.values { if let p = list.first(where: { $0.id == id }) { return p } }
        for list in arxiv.values { if let p = list.first(where: { $0.id == id }) { return p } }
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
        let keys = Self.paperKeys(p)
        let found = people.filter { person in
            authors.contains { person.matches($0) }
                || (person.orcid != nil && !(peopleLinks[person.id]?.isDisjoint(with: keys) ?? true))
        }
        personMatches[p.id] = found
        return found
    }

    /// Keys a paper is known by in `peopleLinks`.
    static func paperKeys(_ p: Paper) -> Set<String> {
        var keys: Set<String> = []
        if let pmid = p.knownPMID { keys.insert("pmid:" + pmid) }
        if !p.doi.isEmpty { keys.insert("doi:" + p.doi.lowercased()) }
        return keys
    }

    /// People's PubMed papers that still match someone (removing a person hides theirs right away).
    var visiblePeoplePapers: [Paper] { peoplePapers.filter { !matchedPeople($0).isEmpty } }

    /// Everything in Weekly: this week's issues, then PubMed, bioRxiv, arXiv and People, once each
    /// (a paper by someone you follow that's also in an issue or a topic list shows only there).
    var allWeeklyPapers: [Paper] {
        var seenIDs = Set<String>(), seenDOIs = Set<String>()
        return (papers + allPubmedPapers + allBioRxivPapers + allMedRxivPapers + allArXivPapers + weeklyPeoplePapers).filter { p in
            guard seenIDs.insert(p.id).inserted else { return false }
            return p.doi.isEmpty || seenDOIs.insert(p.doi.lowercased()).inserted
        }
    }

    /// Weekly ▸ People: papers by the people you follow that Europe PMC first listed last week
    /// (Sunday–Saturday, the same week as PubMed's topics). Taken from the People list, so the same
    /// ORCID / name checks apply; a paper listed late shows in the week it's listed.
    var weeklyPeoplePapers: [Paper] {
        guard !settings.people.isEmpty else { return [] }
        let week = UpdateSchedule.lastWeek().strings("yyyy-MM-dd")
        return visiblePeoplePapers.filter { p in
            guard let day = p.indexed?.prefix(10) else { return false }
            return day >= week.from && day <= week.to
        }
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
    /// What People's list was last fully fetched for: the people, the range and the journal option
    /// (plus a version for changes to how people are searched). Any difference means a full fetch.
    var peopleQueryKey: String {
        let who = settings.people.map { [$0.id.uuidString, $0.lastName, $0.firstName, $0.initials, $0.affiliation, $0.orcid ?? ""].joined(separator: "|") }
        return (["v4", settings.peopleRange.rawValue, String(settings.peopleChosenJournalsOnly), String(settings.peopleOpenAlex)] + who).joined(separator: ";")
    }
    private static let peopleFetchedForKey = "peopleFetchedFor"
    /// People's list was fetched for different settings than the current ones.
    var peopleNeedFullFetch: Bool {
        UserDefaults.standard.string(forKey: Self.peopleFetchedForKey) != peopleQueryKey
    }

    func loadPeople(full: Bool = true) async {
        let people = settings.people
        guard !people.isEmpty else { peoplePapers = []; peopleError = nil; return }
        let full = full || peopleNeedFullFetch
        let key = peopleQueryKey
        peopleLoadGeneration += 1
        let generation = peopleLoadGeneration
        isLoadingPeople = true
        defer { if generation == peopleLoadGeneration { isLoadingPeople = false } }
        let window = full || peoplePapers.isEmpty ? nil : UpdateSchedule.sinceLastPeopleFetch()
        do {
            let client = PubMedClient()
            let journals = settings.peopleChosenJournalsOnly ? settings.activePubmedJournals : nil
            let oldest = settings.peopleRange.days.map { Self.isoDay(Calendar.current.date(byAdding: .day, value: -$0, to: .now)!) }
            // Papers already in the list (the weekly check only fetches details for new ones).
            var have = window == nil ? Set<String>() : Set(peoplePapers.flatMap { Self.paperKeys($0) })
            var found: [Paper] = []
            var links = window == nil ? [UUID: Set<String>]() : peopleLinks
            /// People whose OpenAlex lookup didn't work this time, with the reason.
            var openAlexMissed: [(name: String, reason: String)] = []

            // People without an ORCID iD: PubMed search by name, checked against the author lists.
            let named = people.filter { $0.orcid == nil }
            if !named.isEmpty {
                let ids = window == nil
                    ? try await client.searchPeople(named, journals: journals, days: settings.peopleRange.days)
                    : try await client.searchPeople(named, journals: journals, days: nil, window: window)
                let new = try await client.details(pmids: ids.filter { !have.contains("pmid:" + $0) })
                found += new
                new.forEach { have.formUnion(Self.paperKeys($0)) }
            }

            // People with an ORCID iD: Europe PMC (iD on the paper or claimed on ORCID), plus their
            // OpenAlex author profile if chosen in Settings.
            for person in people {
                guard let orcid = person.orcid else { continue }
                var mine = try await client.papers(orcid: orcid, publishedSince: window == nil ? oldest : nil, indexed: window)
                if settings.peopleOpenAlex {
                    // One person at a time (this loop), each OpenAlex request spaced out. A failure only
                    // affects this person: their papers from earlier fetches are kept.
                    let since = window.map { Self.isoDay(Calendar.current.date(byAdding: .day, value: -120, to: $0.from)!) } ?? oldest
                    do {
                        let works: (pmids: [String], dois: [String])?
                        do {
                            works = try await OpenAlexClient().authorWorks(orcid: orcid, since: since)
                        } catch {
                            throw PeopleLookupError(reason: Self.openAlexReason(error, service: "OpenAlex"))
                        }
                        if let works {
                            let got = Set(mine.flatMap { Self.paperKeys($0) }).union(have)
                            let pmids = Array(Set(works.pmids.filter { !got.contains("pmid:" + $0) }))
                            let dois = Array(Set(works.dois.filter { !got.contains("doi:" + $0) }))
                            do {
                                mine += try await client.details(pmids: pmids)
                                mine += try await client.papers(dois: dois)
                            } catch {
                                throw PeopleLookupError(reason: Self.openAlexReason(error, service: "Europe PMC"))
                            }
                            // Already in the list: still theirs.
                            links[person.id, default: []].formUnion(works.pmids.map { "pmid:" + $0 } + works.dois.map { "doi:" + $0 })
                        }
                    } catch {
                        openAlexMissed.append((person.displayName, (error as? PeopleLookupError)?.reason ?? error.localizedDescription))
                        // A full fetch starts the list afresh: carry over what was found for them before.
                        if window == nil, let before = peopleLinks[person.id] {
                            links[person.id, default: []].formUnion(before)
                            mine += peoplePapers.filter { !Self.paperKeys($0).isDisjoint(with: before) }
                        }
                    }
                }
                if let journals {
                    let wanted = Set(journals.map { $0.lowercased() })
                    mine = mine.filter { ($0.journalName?.lowercased()).map(wanted.contains) ?? false }
                }
                for p in mine { links[person.id, default: []].formUnion(Self.paperKeys(p)) }
                found += mine.filter { have.isDisjoint(with: Self.paperKeys($0)) }
                mine.forEach { have.formUnion(Self.paperKeys($0)) }
            }
            // A newer search (settings changed meanwhile) owns the list now.
            guard generation == peopleLoadGeneration else { return }
            peopleLinks = links
            peopleOpenAlexNote = openAlexMissed.isEmpty ? nil
                : "OpenAlex papers couldn't be updated for " + openAlexMissed.map { "\($0.name) (\($0.reason))" }.joined(separator: ", ")
                    + ". Their papers found before are kept; Refresh to try again."
            let matched = found.filter { !matchedPeople($0).isEmpty }
            var merged = window == nil ? matched : peoplePapers + matched
            var seen = Set<String>()
            merged = merged.filter { seen.insert($0.id).inserted }
            if let oldest { merged = merged.filter { $0.date >= oldest } }
            peoplePapers = merged.sorted { $0.date > $1.date }
            peopleError = nil
            UpdateSchedule.markFetched(UpdateSchedule.people)
            if window == nil { UserDefaults.standard.set(key, forKey: Self.peopleFetchedForKey) }
        } catch {
            guard generation == peopleLoadGeneration else { return }
            UpdateSchedule.markAttempted(UpdateSchedule.people)
            peopleError = peoplePapers.isEmpty
                ? "Couldn't update People: \(error.localizedDescription) Try Refresh in a minute."
                : "PubMed or Europe PMC is busy right now, so People shows the last results. Try Refresh in a minute."
        }
        saveCache()
    }

    /// One person's OpenAlex step failed (the reason is shown under People).
    private struct PeopleLookupError: Error { let reason: String }

    /// A short reason for the People note: "OpenAlex: daily limit reached", "Europe PMC: timed out"…
    private static func openAlexReason(_ error: Error, service: String) -> String {
        if case SourceError.badResponse(_, 429) = error {
            return service == "OpenAlex" ? "OpenAlex's free daily limit is used up; it resets at midnight UTC" : "\(service) is busy"
        }
        if case SourceError.badResponse(_, let code) = error { return "\(service) answered with error \(code)" }
        if let e = error as? URLError {
            switch e.code {
            case .timedOut: return "\(service) timed out"
            case .notConnectedToInternet, .networkConnectionLost: return "no connection"
            default: break
            }
        }
        return "\(service): " + error.localizedDescription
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

    /// Every PubMed paper currently shown (all topics), without duplicates. People's papers have
    /// their own row (Weekly ▸ People).
    var allPubmedPapers: [Paper] {
        var seen = Set<String>()
        return settings.topics.flatMap { pubmedPapers(for: $0) }.filter { seen.insert($0.id).inserted }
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

    // MARK: - medRxiv (Weekly ▸ medRxiv)

    /// A topic's medRxiv preprints, unless medRxiv is off globally or for this topic.
    func medrxivPapers(for topic: TopicGroup) -> [Paper] {
        guard settings.medrxivEnabled, topic.usesMedRxiv else { return [] }
        return medrxiv[topic.id] ?? []
    }

    /// Every medRxiv preprint shown (all topics), newest first, without duplicates.
    var allMedRxivPapers: [Paper] {
        var seen = Set<String>()
        return settings.topics.flatMap { medrxivPapers(for: $0) }.filter { seen.insert($0.id).inserted }.sorted { $0.date > $1.date }
    }

    /// Searches medRxiv (via Europe PMC, like bioRxiv) for each topic's keywords, posted last week.
    func loadMedRxiv() async {
        guard settings.medrxivEnabled else { medrxivError = nil; return }
        let client = PubMedClient()
        let week = UpdateSchedule.lastWeek()
        var failures: [String] = []
        for topic in settings.topics where topic.usesMedRxiv {
            do {
                let found = try await client.searchBioRxiv(keywords: topic.terms, window: week, server: .medrxiv)
                medrxiv[topic.id] = found.filter { matches(topic, $0) }
            } catch {
                failures.append(topic.name)
            }
        }
        let ids = Set(settings.topics.map(\.id))
        medrxiv = medrxiv.filter { ids.contains($0.key) }
        medrxivError = failures.isEmpty ? nil : "Couldn't update medRxiv for " + failures.joined(separator: ", ") + "."
        failures.isEmpty ? UpdateSchedule.markFetched(JournalID.medrxiv.rawValue) : UpdateSchedule.markAttempted(JournalID.medrxiv.rawValue)
        saveCache()
    }

    // MARK: - arXiv (Weekly ▸ arXiv)

    /// A topic's arXiv preprints, unless arXiv is off globally or for this topic.
    func arxivPapers(for topic: TopicGroup) -> [Paper] {
        guard settings.arxivEnabled, topic.usesArXiv else { return [] }
        return arxiv[topic.id] ?? []
    }

    /// Every arXiv preprint shown (all topics), newest first, without duplicates.
    var allArXivPapers: [Paper] {
        var seen = Set<String>()
        return settings.topics.flatMap { arxivPapers(for: $0) }.filter { seen.insert($0.id).inserted }.sorted { $0.date > $1.date }
    }

    /// Searches arXiv for each topic's keywords, submitted last week (Sunday–Saturday). arXiv asks API
    /// users for one request every three seconds, so topics are searched one after another with a pause.
    /// Results are also checked with the app's own keyword matching, like everywhere else.
    func loadArXiv() async {
        guard settings.arxivEnabled else { arxivError = nil; return }
        let client = ArXivClient()
        let week = UpdateSchedule.lastWeek()
        var failures: [String] = []
        var first = true
        for topic in settings.topics where topic.usesArXiv && !topic.terms.isEmpty {
            if !first { try? await Task.sleep(for: .seconds(3)) }
            first = false
            do {
                let found = try await client.searchTopic(keywords: topic.terms, window: week)
                arxiv[topic.id] = found.filter { matches(topic, $0) }
            } catch {
                failures.append(topic.name)
            }
        }
        let ids = Set(settings.topics.map(\.id))
        arxiv = arxiv.filter { ids.contains($0.key) }
        arxivError = failures.isEmpty ? nil : "Couldn't update arXiv for " + failures.joined(separator: ", ") + "."
        failures.isEmpty ? UpdateSchedule.markFetched(JournalID.arxiv.rawValue) : UpdateSchedule.markAttempted(JournalID.arxiv.rawValue)
        saveCache()
    }

    /// Searches PubMed for each topic's keywords in the chosen journals, added last week (Sunday–Saturday).
    /// Papers already in this week's Nature/Science/Cell issues are left out.
    func loadPubMed() async {
        guard settings.pubmedEnabled else { pubmedError = nil; return }
        let week = UpdateSchedule.lastWeek()
        var failures: [String] = []
        for topic in settings.topics where topic.usesPubMed && !topic.terms.isEmpty {
            do {
                pubmed[topic.id] = try await fetchPubMed(for: topic, window: week)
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

    /// One topic's PubMed papers: in the select journals, or in every journal (the newest 100) when
    /// the topic isn't restricted. Papers already in this week's journal issues are left out.
    private func fetchPubMed(for topic: TopicGroup, window: DateWindow) async throws -> [Paper] {
        let client = PubMedClient()
        let journals = topic.restrictsPubMed ? settings.activePubmedJournals : nil
        let ids = try await client.search(keywords: topic.terms, journals: journals, window: window)
        let issueDOIs = Set(papers.map { $0.doi.lowercased() })
        return try await client.details(pmids: ids)
            .filter { !issueDOIs.contains($0.doi.lowercased()) }
            .sorted { $0.date > $1.date }
    }

    /// A topic was added or changed in Settings: fetch its PubMed, bioRxiv and arXiv papers again now,
    /// rather than waiting for Sunday.
    func reloadTopic(_ id: UUID) async {
        guard let topic = settings.topic(id) else { return }
        let week = UpdateSchedule.lastWeek()
        let searchable = !topic.terms.isEmpty
        if settings.pubmedEnabled, topic.usesPubMed, searchable {
            if let found = try? await fetchPubMed(for: topic, window: week) { pubmed[id] = found }
        } else { pubmed[id] = nil }
        if settings.biorxivEnabled, topic.usesBioRxiv, searchable {
            if let found = try? await PubMedClient().searchBioRxiv(keywords: topic.terms, window: week) {
                biorxiv[id] = found.filter { matches(topic, $0) }
            }
        } else { biorxiv[id] = nil }
        if settings.medrxivEnabled, topic.usesMedRxiv, searchable {
            if let found = try? await PubMedClient().searchBioRxiv(keywords: topic.terms, window: week, server: .medrxiv) {
                medrxiv[id] = found.filter { matches(topic, $0) }
            }
        } else { medrxiv[id] = nil }
        if settings.arxivEnabled, topic.usesArXiv, searchable {
            if let found = try? await ArXivClient().searchTopic(keywords: topic.terms, window: week) {
                arxiv[id] = found.filter { matches(topic, $0) }
            }
        } else { arxiv[id] = nil }
        saveCache()
        publishWidget()
    }

    /// The topic test in Settings → Filters: how many papers this filter's own searches bring in for last
    /// week (bioRxiv and arXiv after the app's keyword check, as listed). nil: that search failed.
    struct TopicCounts: Equatable {
        enum Source: CaseIterable { case pubmedSelect, pubmedAll, biorxiv, medrxiv, arxiv }
        var values: [Source: Int] = [:]
        /// Still waiting for these (Europe PMC, behind bioRxiv, can take 5–20 seconds).
        var pending: Set<Source> = Set(Source.allCases)
        subscript(_ s: Source) -> Int? { values[s] }
    }

    /// Runs the four counts at once and reports after each one, so fast sources show straight away.
    private func countMatching(_ topic: TopicGroup, _ papers: [Paper]) -> Int {
        papers.filter { matches(topic, $0) }.count
    }

    func testCounts(for topic: TopicGroup, update: @MainActor (TopicCounts) -> Void) async {
        let week = UpdateSchedule.lastWeek()
        let terms = topic.terms
        let journals = settings.activePubmedJournals
        var counts = TopicCounts()
        update(counts)
        await withTaskGroup(of: (TopicCounts.Source, Int?).self) { group in
            let pm = PubMedClient()
            group.addTask { (.pubmedSelect, try? await pm.count(keywords: terms, journals: journals, window: week)) }
            group.addTask { (.pubmedAll, try? await pm.count(keywords: terms, journals: nil, window: week)) }
            // bioRxiv and arXiv: the same search as the weekly fetch, then the app's own keyword check,
            // so the number is what this filter adds to the list.
            group.addTask {
                guard let found = try? await pm.searchBioRxiv(keywords: terms, window: week) else { return (.biorxiv, nil) }
                return (.biorxiv, await self.countMatching(topic, found))
            }
            group.addTask {
                guard let found = try? await pm.searchBioRxiv(keywords: terms, window: week, server: .medrxiv) else { return (.medrxiv, nil) }
                return (.medrxiv, await self.countMatching(topic, found))
            }
            group.addTask {
                guard let found = try? await ArXivClient().searchTopic(keywords: terms, window: week) else { return (.arxiv, nil) }
                return (.arxiv, await self.countMatching(topic, found))
            }
            for await (source, value) in group {
                counts.pending.remove(source)
                counts.values[source] = value
                update(counts)
            }
        }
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
        let doMedRxiv = settings.medrxivEnabled && (medrxiv.isEmpty || UpdateSchedule.isDue(JournalID.medrxiv.rawValue))
        let doArXiv = settings.arxivEnabled && (arxiv.isEmpty || UpdateSchedule.isDue(JournalID.arxiv.rawValue))
        let doPeople = !settings.people.isEmpty && (peoplePapers.isEmpty || peopleNeedFullFetch || UpdateSchedule.isDue(UpdateSchedule.people))
        guard !journals.isEmpty || doPubMed || doBioRxiv || doMedRxiv || doArXiv || doPeople else {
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

        // Sunday: last week's PubMed, bioRxiv and arXiv papers for each topic, and new papers by followed people.
        if doPubMed { await loadPubMed() }
        if doBioRxiv { await loadBioRxiv() }
        if doMedRxiv { await loadMedRxiv() }
        if doArXiv { await loadArXiv() }
        if doPeople { await loadPeople(full: peoplePapers.isEmpty) }

        // Types, subject areas and open abstracts from OpenAlex (it can lag a few days, so retry gaps).
        let missing = (papers + allPubmedPapers + weeklyPeoplePapers).filter { openAlex[$0.id]?.type == nil || openAlex[$0.id]?.fields.isEmpty == true }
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
        if let t = typeOverride(p) { return t.singular }
        if p.journal == .pubmed { return contentType(p).singular }   // PubMed's own types read like "Journal Article"
        if let t = details[p.id]?.articleType, !t.isEmpty { return t }
        if let t = p.feedType, !t.isEmpty { return t }
        return contentType(p).singular
    }

    /// The key a reassigned type is kept under: the DOI, so it holds wherever the paper shows up
    /// (Weekly, PubMed, Collections) and after every refresh; the app's id for papers without one.
    private func overrideKey(_ p: Paper) -> String { p.doi.isEmpty ? p.id : p.doi.lowercased() }

    /// The type you chose with Reassign, if any.
    func typeOverride(_ p: Paper) -> ContentType? { settings.typeOverrides[overrideKey(p)] }

    /// Right-click ▸ Reassign: file the paper under another type (nil: back to the automatic one).
    func reassign(_ p: Paper, to type: ContentType?) {
        let key = overrideKey(p)
        settings.typeOverrides[key] = nil
        // Only keep a choice that differs from what the app works out by itself.
        if let type, type != contentType(p) { settings.typeOverrides[key] = type }
        publishWidget()
    }

    /// News, research article, review or other.
    func contentType(_ p: Paper) -> ContentType {
        if let t = typeOverride(p) { return t }
        return ContentType.classify(p, springerType: details[p.id]?.articleType, openAlexType: openAlex[p.id]?.type)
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
        guard settings.summarySource == .ai, Summarizer.isAvailable, !isSummarizing, !awaitingIssues else { return }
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

    /// What the widget can carry: news from any source, plus everything else the week's issues print
    /// outside their research sections — Nature's Opinion, Books & Arts, Work and News & Views,
    /// Science's editorials, Policy Forum, Books et al. and Working Life, Cell's previews and
    /// commentaries. Research articles and reviews never appear, nor do letter replies ("Reply to
    /// Sonmez: ..."), and "other" from the topic sources (PubMed's errata and editorials, preprints)
    /// stays out: those are searches, not an issue.
    func isWidgetItem(_ p: Paper) -> Bool {
        switch contentType(p) {
        case .news: true
        case .other: JournalID.issueJournals.contains(p.journal) && !p.isLetterReply
        case .research, .review: false
        }
    }

    func widgetPapers() -> [Paper] {
        // Every news item in the issues ticked in Settings -> Widget, with no filters at all: the
        // field filters and the
        // widget's topic selection both judge research subjects, and news is short and general, so
        // neither applies here. The selection still decides whether PubMed, bioRxiv, medRxiv, arXiv
        // and People add anything of their own. Only items dismissed by hand are left out.
        var list = papers.filter { settings.widgetJournals.contains($0.journal) && isWidgetItem($0) }
        if !settings.widgetSelection.allThisWeek {
            var seen = Set(list.map(\.id))
            var extra = settings.topics(in: settings.widgetSelection).flatMap { pubmedPapers(for: $0) }
            extra += settings.topics(in: settings.widgetSelection).flatMap { biorxivPapers(for: $0) }
            extra += settings.topics(in: settings.widgetSelection).flatMap { medrxivPapers(for: $0) }
            extra += settings.topics(in: settings.widgetSelection).flatMap { arxivPapers(for: $0) }
            if settings.widgetSelection.people == true { extra += weeklyPeoplePapers }
            list += extra.filter { seen.insert($0.id).inserted && isWidgetItem($0) }
        }
        return list.filter { !isDismissed($0) }
    }

    func publishWidget() {
        guard !awaitingIssues else { return }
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

    // MARK: - Save to folder: Papers/, Collections/ and tmp/

    /// The folder chosen in Settings ("Save to"). It holds:
    /// - Papers/ — papers the user saved with "Save file" (kept), named "LastName_year_journal_title.pdf"
    ///             (called saved/ before; moved at launch, see migrateFolderLayout)
    /// - Collections/ — label subfolders only (called files/, then Papers/ before), each holding Finder aliases to PDFs in Papers/
    /// - tmp/   — PDFs fetched for reading (Nature auto-downloads, Science/Cell PDFs picked up from
    ///            the browser) and Cell full issues; anything older than 30 days is deleted.
    ///
    /// Until the user chooses one, the app works in a private folder inside its own container (nothing
    /// appears in Downloads or anywhere else they'd see); choosing a folder moves that content into it.
    /// Users of older versions who never chose a folder keep ~/Downloads/Weekly Papers if they saved,
    /// labelled or noted anything there.
    var downloadFolder: URL {
        if let accessedFolder { return accessedFolder }
        if let legacy = Self.legacyFolderInUse { return legacy }
        return Self.internalFolder
    }

    /// True once the user has a real folder (chosen, or the old default they've been using).
    var hasFolder: Bool { accessedFolder != nil || Self.legacyFolderInUse != nil }

    /// The app's private working folder, used only until a folder is chosen.
    static let internalFolder = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!
        .appendingPathComponent("Working folder", isDirectory: true)

    /// The old default, ~/Downloads/Weekly Papers, when it holds something the user made (not just tmp/).
    static let legacyFolderInUse: URL? = {
        let fm = FileManager.default
        let dir = fm.urls(for: .downloadsDirectory, in: .userDomainMask).first!.appendingPathComponent("Weekly Papers", isDirectory: true)
        let kept = ((try? fm.contentsOfDirectory(atPath: dir.path)) ?? []).filter { $0 != "tmp" && !$0.hasPrefix(".") }
        let hasContent = kept.contains { name in
            var isDir: ObjCBool = false
            let path = dir.appendingPathComponent(name).path
            guard fm.fileExists(atPath: path, isDirectory: &isDir) else { return false }
            return !isDir.boolValue || !((try? fm.contentsOfDirectory(atPath: path)) ?? []).filter { !$0.hasPrefix(".") }.isEmpty
        }
        return hasContent ? dir : nil
    }()

    /// Papers/ holds the saved PDFs; Collections/ holds the label folders (aliases into Papers/).
    var papersFolder: URL { downloadFolder.appendingPathComponent("Papers", isDirectory: true) }
    var collectionsFolder: URL { downloadFolder.appendingPathComponent("Collections", isDirectory: true) }

    /// tmp/ in the folder, or the app's own caches while syncing (downloads for reading stay on this Mac).
    var tmpFolder: URL { syncEnabled ? Self.localTmpFolder : downloadFolder.appendingPathComponent("tmp", isDirectory: true) }
    static let tmpRetention: TimeInterval = 30 * 86400

    func setDownloadFolder(_ url: URL) {
        let previous = accessedFolder == nil && Self.legacyFolderInUse == nil ? Self.internalFolder : nil
        settings.folderBookmark = try? url.bookmarkData(options: Self.bookmarkOptions, includingResourceValuesForKeys: nil, relativeTo: nil)
        accessedFolder?.stopAccessingSecurityScopedResource()
        accessedFolder = nil
        startFolderAccess()
        if let previous, accessedFolder != nil {
            migrateFolderLayout(in: previous)
            moveContents(of: previous, into: downloadFolder)
        }
        refreshFullIssueIndex()
        migrateFolderLayout(in: downloadFolder)
        migrateSavedOutOfFiles()
        refreshLabels()
        refreshSupplements()
        scheduleBackup()
    }

    /// Moves everything from the private working folder into the newly chosen one (never overwriting).
    private func moveContents(of source: URL, into dest: URL) {
        let fm = FileManager.default
        guard source.standardizedFileURL != dest.standardizedFileURL,
              let items = try? fm.contentsOfDirectory(at: source, includingPropertiesForKeys: [.isDirectoryKey]) else { return }
        for item in items where !item.lastPathComponent.hasPrefix(".") {
            let target = dest.appendingPathComponent(item.lastPathComponent)
            let isDir = (try? item.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) ?? false
            if !fm.fileExists(atPath: target.path) {
                try? fm.moveItem(at: item, to: target)
            } else if isDir {
                moveContents(of: item, into: target)
            }
        }
        try? fm.removeItem(at: source)
    }

    #if os(macOS)
    /// Asks for the folder (first launch, or before the first "Save file"). Returns false if cancelled.
    @discardableResult
    func chooseFolder() -> Bool {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.canCreateDirectories = true
        panel.prompt = "Use Folder"
        panel.message = "Choose a folder for Weekly Papers. Your saved papers, label folders, notes and citations will be stored here."
        if let current = accessedFolder ?? Self.legacyFolderInUse { panel.directoryURL = current }
        else { panel.directoryURL = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first }
        guard panel.runModal() == .OK, let url = panel.url else { return false }
        if offerRestore(from: url) { return false }   // restoring; the app restarts
        setDownloadFolder(url)
        startAutoDownloads()
        offerToJoinSync()   // another Mac already syncs through this folder
        return true
    }
    #else
    /// On iPad the folder is picked in a Files sheet (ContentView shows it), so this only asks for it.
    /// Returns false: whatever needed the folder is tried again once it's chosen.
    @discardableResult
    func chooseFolder() -> Bool {
        Task {
            if let url = await Platform.pickFolder() { await useChosenFolder(url) }
        }
        return false
    }

    /// The folder picked in the Files sheet: resume from its backup if asked, then use it.
    func useChosenFolder(_ url: URL) async {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        if let backup = restorableBackup(in: url) {
            let choice = await Platform.ask(Self.restoreTitle, Self.restoreMessage(backup), buttons: ["Resume", "Start Fresh"])
            if choice == 0 {
                restore(backup, from: url)
                _ = await Platform.ask("Restored", "Close Weekly Papers and open it again to finish (swipe it away in the app switcher).", buttons: ["OK"])
                return
            }
            keepPreviousBackup(in: url)
        }
        setDownloadFolder(url)
        startAutoDownloads()
        if let q = joinSyncQuestion(), await Platform.ask(q.title, q.message, buttons: ["Turn On Sync", "Not Now"]) == 0 {
            setSyncEnabled(true)
        }
    }
    #endif

    #if os(macOS)
    static let bookmarkOptions: URL.BookmarkCreationOptions = .withSecurityScope
    static let resolveOptions: URL.BookmarkResolutionOptions = .withSecurityScope
    #else
    static let bookmarkOptions: URL.BookmarkCreationOptions = []
    static let resolveOptions: URL.BookmarkResolutionOptions = []
    #endif

    private func startFolderAccess() {
        guard let data = settings.folderBookmark else { return }
        var stale = false
        guard let url = try? URL(resolvingBookmarkData: data, options: Self.resolveOptions, relativeTo: nil, bookmarkDataIsStale: &stale),
              url.startAccessingSecurityScopedResource() else { return }
        accessedFolder = url
        if stale { settings.folderBookmark = try? url.bookmarkData(options: Self.bookmarkOptions, includingResourceValuesForKeys: nil, relativeTo: nil) }
    }

    // MARK: - Saved files and tmp copies

    /// The paper's PDF in Papers/, if the user saved it.
    func savedFile(for p: Paper) -> URL? {
        let url = papersFolder.appendingPathComponent(p.suggestedFileName)
        return Coordinated.exists(url) ? url : nil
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
        // arXiv is free: no proxy. PubMed papers open the journal's page, through the proxy even when
        // open access (the journal's own PDF may still need a library login).
        if p.journal == .arxiv { return p.pdfURL }
        if p.journal == .pubmed { return settings.proxied(p.pdfURL) }
        return isOpenAccess(p) ? p.pdfURL : settings.proxied(p.pdfURL)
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

    /// "Save file": copies the paper's PDF into Papers/ as "LastName_year_journal_title.pdf".
    /// Uses the copy the app already has; Nature papers are fetched first if needed.
    @discardableResult
    func saveFile(_ p: Paper) async -> URL? {
        if let saved = savedFile(for: p) { return saved }
        // Saved papers belong in the user's own folder, so ask for it first.
        if !hasFolder && !chooseFolder() { return nil }
        if readableFile(for: p) == nil, p.journal.allowsBackgroundDownload { await fetchToTmp(p) }
        guard let source = readableFile(for: p) else { return nil }
        do {
            let dest = papersFolder.appendingPathComponent(p.suggestedFileName)
            try FileManager.default.createDirectory(at: papersFolder, withIntermediateDirectories: true)
            try FileManager.default.copyItem(at: source, to: dest)
            status[p.id] = nil
            didSave(p)
            return dest
        } catch {
            status[p.id] = .failed("Couldn't save: \(error.localizedDescription)")
            return nil
        }
    }

    /// Brings a PDF the user downloaded in their browser into tmp/ (it can then be saved to Papers/).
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
        guard settings.downloadLevel == .openAccess, !awaitingIssues else { autoDownloadNote = nil; return }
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
        biorxiv = c.biorxiv ?? [:]; medrxiv = c.medrxiv ?? [:]; arxiv = c.arxiv ?? [:]; peopleLinks = c.peopleLinks ?? [:]
    }

    func saveCache() {
        let c = Cache(issues: issues, details: details, fieldMembers: fieldMembers, aiSummaries: aiSummaries, openAlex: openAlex, pubmed: pubmed, peoplePapers: peoplePapers, biorxiv: biorxiv, arxiv: arxiv, medrxiv: medrxiv, peopleLinks: peopleLinks)
        try? JSONEncoder().encode(c).write(to: cacheURL, options: .atomic)
    }

    /// After a sign-in, let paywalled papers be tried again.
    func clearSignInFlags() {
        for (id, s) in status where s == .needsSignIn { status[id] = nil }
        autoDownloadNote = nil
    }

    func clearAISummaries() { aiSummaries = [:]; saveCache(); publishWidget() }
}
