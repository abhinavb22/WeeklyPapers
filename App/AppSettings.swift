import Foundation
import Observation

/// Paywalled papers are never fetched automatically — only when the user opens or saves them.
enum DownloadLevel: String, CaseIterable, Identifiable {
    case openAccess, none
    var id: String { rawValue }
    var title: String {
        switch self {
        case .openAccess: "Open-access papers automatically"
        case .none: "Only papers I open or save"
        }
    }
}

enum SummarySource: String, CaseIterable, Identifiable {
    case nature, ai
    var id: String { rawValue }
    var title: String { self == .nature ? "Publisher's abstract" : "Apple Intelligence summary" }
}

enum FilteredDisplay: String, CaseIterable, Identifiable {
    case dim, hide
    var id: String { rawValue }
    var title: String { self == .dim ? "Show dimmed" : "Hide" }
}

/// How far back People looks on PubMed.
enum PeopleRange: String, CaseIterable, Identifiable {
    case everything, months3, year1, years5, years10
    var id: String { rawValue }
    var title: String {
        switch self {
        case .everything: "Everything"
        case .months3: "Last 3 months"
        case .year1: "Last year"
        case .years5: "Last 5 years"
        case .years10: "Last 10 years"
        }
    }
    /// nil = no date limit.
    var days: Int? {
        switch self {
        case .everything: nil
        case .months3: 92
        case .year1: 365
        case .years5: 5 * 365 + 1
        case .years10: 10 * 365 + 3
        }
    }
}

/// Which papers count as "wanted" for automatic downloads and the widget:
/// everything this week (after field filters), or papers matching any of the chosen topics.
struct PaperSelection: Hashable, Codable {
    var allThisWeek = true
    var topicIDs: Set<UUID> = []
    var people: Bool? = nil     // include papers by followed people (nil in older saved settings = off)

    static let thisWeek = PaperSelection()
}

/// User preferences, persisted in UserDefaults.
@Observable @MainActor
final class AppSettings {
    private let d = UserDefaults.standard

    var downloadLevel: DownloadLevel { didSet { d.set(downloadLevel.rawValue, forKey: "downloadLevel") } }
    /// Security-scoped bookmark of the user's chosen download folder (nil = ~/Downloads/Weekly Papers).
    var folderBookmark: Data? { didSet { d.set(folderBookmark, forKey: "folderBookmark") } }
    /// e.g. "https://login.ezproxy.myschool.edu/login?url="
    var proxyPrefix: String { didSet { d.set(proxyPrefix, forKey: "proxyPrefix") } }
    var downloadNews: Bool { didSet { d.set(downloadNews, forKey: "downloadNews") } }
    /// "Email…" drafts: subject and body, with {title}, {link} and the other EmailTemplate fields.
    var emailSubject: String { didSet { d.set(emailSubject, forKey: "emailSubject") } }
    var emailBody: String { didSet { d.set(emailBody, forKey: "emailBody") } }
    /// Check times changed in Settings ▸ Data ▸ Update Times (see UpdateSchedule); others use the defaults.
    var updateSchedules: [String: [UpdateSchedule.Slot]] { didSet { saveJSON(updateSchedules, UpdateSchedule.customKey) } }
    /// Types you reassigned by hand (right-click ▸ Reassign), by paper key (DOI, or id without one).
    var typeOverrides: [String: ContentType] { didSet { saveJSON(typeOverrides, "typeOverrides") } }
    /// Free Springer Nature API key (for abstracts). Stored in the Keychain.
    var springerKey: String { didSet { Keychain.write(springerKey, for: "springerKey") } }

    var excludedFields: Set<Field> { didSet { saveJSON(excludedFields, "excludedFields") } }
    var topics: [TopicGroup] { didSet { saveJSON(topics, "topics") } }
    var filteredDisplay: FilteredDisplay { didSet { d.set(filteredDisplay.rawValue, forKey: "filteredDisplay") } }
    /// Researchers to follow; their papers appear together under People.
    /// Followed people A–Z by first name (then surname), as lists show them. Stored in the order added.
    var peopleByFirstName: [Person] {
        people.sorted {
            let a = [$0.firstName.isEmpty ? $0.initials : $0.firstName, $0.lastName]
            let b = [$1.firstName.isEmpty ? $1.initials : $1.firstName, $1.lastName]
            return a.joined(separator: " ").localizedStandardCompare(b.joined(separator: " ")) == .orderedAscending
        }
    }
    var people: [Person] { didSet { saveJSON(people, "people") } }
    /// Limit People's PubMed search to the chosen journals (default: any journal).
    var peopleChosenJournalsOnly: Bool { didSet { d.set(peopleChosenJournalsOnly, forKey: "peopleChosenJournalsOnly") } }
    /// How far back People goes (Weekly only ever shows their last 30 days).
    var peopleRange: PeopleRange { didSet { d.set(peopleRange.rawValue, forKey: "peopleRange") } }
    /// People with an ORCID iD: also take the papers on their OpenAlex author profile (finds papers
    /// where the iD isn't on the paper, e.g. as a middle author; slower). Default: Europe PMC only.
    var peopleOpenAlex: Bool { didSet { d.set(peopleOpenAlex, forKey: "peopleOpenAlex") } }

    /// PubMed papers in topic views.
    var pubmedEnabled: Bool { didSet { d.set(pubmedEnabled, forKey: "pubmedEnabled") } }
    /// bioRxiv preprints for your topics (Weekly ▸ bioRxiv).
    var biorxivEnabled: Bool { didSet { d.set(biorxivEnabled, forKey: "biorxivEnabled") } }
    /// medRxiv preprints for your topics (Weekly ▸ medRxiv).
    var medrxivEnabled: Bool { didSet { d.set(medrxivEnabled, forKey: "medrxivEnabled") } }
    /// arXiv preprints for your topics (Weekly ▸ arXiv).
    var arxivEnabled: Bool { didSet { d.set(arxivEnabled, forKey: "arxivEnabled") } }
    /// Catalog journals switched off (stored this way so journals added to the catalog later start on).
    var pubmedJournalsOff: Set<String> { didSet { saveJSON(pubmedJournalsOff, "pubmedJournalsOff") } }
    /// Extra journals the user added, by NLM abbreviation.
    var customPubmedJournals: [String] { didSet { saveJSON(customPubmedJournals, "customPubmedJournals") } }

    var activePubmedJournals: [String] {
        PubMedCatalog.all.filter { !pubmedJournalsOff.contains($0) } + customPubmedJournals
    }

    /// Journals to follow. Default: all of them.
    var enabledJournals: Set<JournalID> { didSet { saveJSON(enabledJournals, "enabledJournals") } }
    /// Types shown in the app's list (filter bar at the top). Default: news, research articles, reviews.
    var listTypes: Set<ContentType> { didSet { saveJSON(listTypes, "listTypes") } }
    var downloadSelection: PaperSelection { didSet { saveJSON(downloadSelection, "downloadSelection") } }

    var summarySource: SummarySource { didSet { d.set(summarySource.rawValue, forKey: "summarySource") } }
    var widgetSelection: PaperSelection { didSet { saveJSON(widgetSelection, "widgetSelection") } }
    /// Journals whose news the widget shows (Settings → Widget). Default: Nature and Science, the two
    /// that run a newsroom; Cell and PNAS print almost nothing outside their research sections.
    var widgetJournals: Set<JournalID> { didSet { saveJSON(widgetJournals, "widgetJournals") } }
    var rotationMinutes: Int {
        didSet { AppGroup.defaults.set(rotationMinutes, forKey: AppGroup.Key.rotationMinutes) }
    }

    init() {
        downloadLevel = DownloadLevel(rawValue: d.string(forKey: "downloadLevel") ?? "") ?? .openAccess
        folderBookmark = d.data(forKey: "folderBookmark")
        proxyPrefix = d.string(forKey: "proxyPrefix") ?? ""
        emailSubject = d.string(forKey: "emailSubject") ?? EmailTemplate.defaultSubject
        emailBody = d.string(forKey: "emailBody") ?? EmailTemplate.defaultBody
        updateSchedules = Self.loadJSON(UpdateSchedule.customKey) ?? [:]
        typeOverrides = Self.loadJSON("typeOverrides") ?? [:]
        downloadNews = d.object(forKey: "downloadNews") as? Bool ?? false
        springerKey = Keychain.read("springerKey") ?? ""
        excludedFields = Self.loadJSON("excludedFields") ?? []
        topics = Self.loadJSON("topics") ?? [
            TopicGroup(name: "Mitochondria", keywords: "mitochondri*, mtDNA, oxidative phosphorylation"),
            TopicGroup(name: "Copper", keywords: "copper, cuproptosis"),
        ]
        filteredDisplay = FilteredDisplay(rawValue: d.string(forKey: "filteredDisplay") ?? "") ?? .dim
        listTypes = Self.loadJSON("listTypes") ?? Set(ContentType.allCases)
        enabledJournals = Self.loadJSON("enabledJournals") ?? Set(JournalID.flagship)
        widgetJournals = Self.loadJSON("widgetJournals") ?? [.nature, .science]
        pubmedEnabled = d.object(forKey: "pubmedEnabled") as? Bool ?? true
        biorxivEnabled = d.object(forKey: "biorxivEnabled") as? Bool ?? true
        medrxivEnabled = d.object(forKey: "medrxivEnabled") as? Bool ?? true
        arxivEnabled = d.object(forKey: "arxivEnabled") as? Bool ?? true
        people = Self.loadJSON("people") ?? []
        peopleChosenJournalsOnly = d.bool(forKey: "peopleChosenJournalsOnly")
        peopleRange = PeopleRange(rawValue: d.string(forKey: "peopleRange") ?? "") ?? .everything
        peopleOpenAlex = d.bool(forKey: "peopleOpenAlex")
        pubmedJournalsOff = Self.loadJSON("pubmedJournalsOff") ?? []
        customPubmedJournals = Self.loadJSON("customPubmedJournals") ?? []
        downloadSelection = Self.loadJSON("downloadSelection") ?? .thisWeek
        summarySource = SummarySource(rawValue: d.string(forKey: "summarySource") ?? "") ?? .nature
        widgetSelection = Self.loadJSON("widgetSelection") ?? .thisWeek
        let minutes = AppGroup.defaults.integer(forKey: AppGroup.Key.rotationMinutes)
        rotationMinutes = minutes > 0 ? minutes : 30
    }

    /// Re-reads the settings another Mac may have changed (sync wrote them to UserDefaults). Only
    /// values that differ are assigned, so nothing else is disturbed. Same defaults as init.
    func reloadSyncedValues() {
        func update<T: Equatable>(_ kp: ReferenceWritableKeyPath<AppSettings, T>, _ value: T) {
            if self[keyPath: kp] != value { self[keyPath: kp] = value }
        }
        update(\.downloadLevel, DownloadLevel(rawValue: d.string(forKey: "downloadLevel") ?? "") ?? .openAccess)
        update(\.proxyPrefix, d.string(forKey: "proxyPrefix") ?? "")
        update(\.emailSubject, d.string(forKey: "emailSubject") ?? EmailTemplate.defaultSubject)
        update(\.emailBody, d.string(forKey: "emailBody") ?? EmailTemplate.defaultBody)
        update(\.updateSchedules, Self.loadJSON(UpdateSchedule.customKey) ?? [:])
        update(\.typeOverrides, Self.loadJSON("typeOverrides") ?? [:])
        update(\.downloadNews, d.object(forKey: "downloadNews") as? Bool ?? false)
        update(\.excludedFields, Self.loadJSON("excludedFields") ?? [])
        if let t: [TopicGroup] = Self.loadJSON("topics") { update(\.topics, t) }
        update(\.filteredDisplay, FilteredDisplay(rawValue: d.string(forKey: "filteredDisplay") ?? "") ?? .dim)
        update(\.listTypes, Self.loadJSON("listTypes") ?? Set(ContentType.allCases))
        update(\.enabledJournals, Self.loadJSON("enabledJournals") ?? Set(JournalID.flagship))
        update(\.widgetJournals, Self.loadJSON("widgetJournals") ?? [.nature, .science])
        update(\.pubmedEnabled, d.object(forKey: "pubmedEnabled") as? Bool ?? true)
        update(\.biorxivEnabled, d.object(forKey: "biorxivEnabled") as? Bool ?? true)
        update(\.medrxivEnabled, d.object(forKey: "medrxivEnabled") as? Bool ?? true)
        update(\.arxivEnabled, d.object(forKey: "arxivEnabled") as? Bool ?? true)
        update(\.people, Self.loadJSON("people") ?? [])
        update(\.peopleChosenJournalsOnly, d.bool(forKey: "peopleChosenJournalsOnly"))
        update(\.peopleRange, PeopleRange(rawValue: d.string(forKey: "peopleRange") ?? "") ?? .everything)
        update(\.peopleOpenAlex, d.bool(forKey: "peopleOpenAlex"))
        update(\.pubmedJournalsOff, Self.loadJSON("pubmedJournalsOff") ?? [])
        update(\.customPubmedJournals, Self.loadJSON("customPubmedJournals") ?? [])
        update(\.downloadSelection, Self.loadJSON("downloadSelection") ?? .thisWeek)
        update(\.summarySource, SummarySource(rawValue: d.string(forKey: "summarySource") ?? "") ?? .nature)
        update(\.widgetSelection, Self.loadJSON("widgetSelection") ?? .thisWeek)
    }

    func topic(_ id: UUID) -> TopicGroup? { topics.first { $0.id == id } }

    /// Topics in a selection that still exist (deleted topics are ignored).
    func topics(in selection: PaperSelection) -> [TopicGroup] {
        topics.filter { selection.topicIDs.contains($0.id) }
    }

    func label(for selection: PaperSelection) -> String {
        if selection.allThisWeek { return "This week" }
        var names = topics(in: selection).map(\.name)
        if selection.people == true { names.append("People") }
        return names.isEmpty ? "Nothing chosen" : names.joined(separator: " + ")
    }

    /// Wraps a nature.com URL in the library proxy, when one is set.
    func proxied(_ url: URL) -> URL {
        let prefix = proxyPrefix.trimmingCharacters(in: .whitespaces)
        guard !prefix.isEmpty else { return url }
        if prefix.contains("url=") || prefix.hasSuffix("=") {
            let encoded = url.absoluteString.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? url.absoluteString
            return URL(string: prefix + encoded) ?? url
        }
        return URL(string: prefix + url.absoluteString) ?? url
    }

    private func saveJSON<T: Encodable>(_ value: T, _ key: String) {
        d.set(try? JSONEncoder().encode(value), forKey: key)
    }

    private static func loadJSON<T: Decodable>(_ key: String) -> T? {
        guard let data = UserDefaults.standard.data(forKey: key) else { return nil }
        return try? JSONDecoder().decode(T.self, from: data)
    }
}
