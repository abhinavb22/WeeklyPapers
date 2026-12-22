import Foundation

/// Values and storage shared between the app and its widget (through the App Group container).
enum AppGroup {
    #if WEEKLY_PAPERS_DESKTOP
    static let id = "2535BCAZHN.weeklypapers.desktop"   // the Electron app's, so the Swift app's stays its own
    #elseif os(macOS)
    static let id = "2535BCAZHN.weeklypapers"
    #else
    static let id = "group.com.weeklypapers.app"   // iOS needs the "group." form
    #endif
    static let widgetKind = "WeeklyPapersWidget"

    static var defaults: UserDefaults { UserDefaults(suiteName: id) ?? .standard }

    static var containerURL: URL {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: id)
            ?? FileManager.default.temporaryDirectory
    }

    static var snapshotURL: URL { containerURL.appendingPathComponent("widget-snapshot.json") }

    enum Key {
        static let widgetIndex = "widgetIndex"          // paper shown at `widgetAnchor`
        static let widgetAnchor = "widgetAnchor"        // when the user last stepped with the arrows
        static let rotationMinutes = "widgetRotationMinutes"
    }
}

/// One card shown in the widget.
struct WidgetPaper: Codable, Hashable, Identifiable {
    var id: String          // Nature article id, e.g. "s41586-026-11231-x"
    var title: String
    var typeLabel: String   // "Article", "News", "News & Views", ...
    var summary: String
    var isAISummary: Bool
    var journal: String? = nil      // "Nature", "Science", "Cell"
    var issueDate: String? = nil    // that journal's issue date, "26 Nov 2026"
}

/// Everything the widget needs, written by the app whenever the issue, filters or summaries change.
struct WidgetSnapshot: Codable {
    var journal: String
    var issueLabel: String  // "Vol 659 · Issue 8142"
    var issueDate: String   // "26 Nov 2026"
    var sourceLabel: String // "This week" or a topic name
    var papers: [WidgetPaper]
    var updated: Date

    static func load() -> WidgetSnapshot? {
        guard let data = try? Data(contentsOf: AppGroup.snapshotURL) else { return nil }
        return try? JSONDecoder().decode(WidgetSnapshot.self, from: data)
    }

    func save() throws {
        let data = try JSONEncoder().encode(self)
        try data.write(to: AppGroup.snapshotURL, options: .atomic)
    }

    static let sample = WidgetSnapshot(
        journal: "Nature",
        issueLabel: "Vol 659 · Issue 8142",
        issueDate: "26 Nov 2026",
        sourceLabel: "This week",
        papers: [
            WidgetPaper(id: "sample",
                        title: "Rare-variant genetic architecture of height in over 1.4 million individuals",
                        typeLabel: "Article",
                        summary: "Rare gene variants found in a study of 1.4 million people can change adult height by up to 17 centimetres.",
                        isAISummary: false)
        ],
        updated: .now)
}

/// weeklypapers://open?id=<article id> — used by the widget to open a paper in the app.
enum DeepLink {
    static let scheme = "weeklypapers"

    static func url(for paperID: String) -> URL {
        var c = URLComponents()
        c.scheme = scheme
        c.host = "open"
        c.queryItems = [URLQueryItem(name: "id", value: paperID)]
        return c.url!
    }

    /// weeklypapers://reading-list — opens the app on My reading list (the widget's header and empty space).
    static let readingListURL = URL(string: "\(scheme)://reading-list")!

    static func isReadingList(_ url: URL) -> Bool { url.scheme == scheme && url.host == "reading-list" }

    /// weeklypapers://add?doi=…&pmid=…&arxiv=…&title=…&url=… — sent by the browser button (bookmarklet)
    /// to add the paper on the page to Collections.
    static func addRequest(from url: URL) -> [String: String]? {
        guard url.scheme == scheme, url.host == "add" else { return nil }
        var fields: [String: String] = [:]
        for item in URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? [] {
            if let v = item.value?.trimmingCharacters(in: .whitespacesAndNewlines), !v.isEmpty { fields[item.name] = v }
        }
        return fields
    }

    static func paperID(from url: URL) -> String? {
        guard url.scheme == scheme, url.host == "open" else { return nil }
        return URLComponents(url: url, resolvingAgainstBaseURL: false)?
            .queryItems?.first(where: { $0.name == "id" })?.value
    }
}
