import Foundation

/// One paper on "My reading list". The title and journal are copied in so the widget can show
/// them without the app running.
struct ReadingItem: Codable, Identifiable, Hashable {
    var id: String          // the paper's id (it's in Collections)
    var title: String
    var journal: String
    var date: String        // "2026-11-25"
    var read: Bool = false
    var added: Date = .now
}

/// The reading list, in your order, stored in the App Group container so the app and the widget
/// both read and change it (the widget's tick circles mark papers as read).
enum ReadingList {
    static let widgetKind = "WeeklyPapersReadingList"

    static var url: URL { AppGroup.containerURL.appendingPathComponent("reading-list.json") }

    static func load() -> [ReadingItem] {
        guard let data = try? Data(contentsOf: url) else { return [] }
        return (try? JSONDecoder().decode([ReadingItem].self, from: data)) ?? []
    }

    static func save(_ items: [ReadingItem]) {
        try? JSONEncoder().encode(items).write(to: url, options: .atomic)
    }

    /// Ticks or unticks a paper (used by the widget).
    static func toggleRead(_ id: String) {
        var items = load()
        guard let i = items.firstIndex(where: { $0.id == id }) else { return }
        items[i].read.toggle()
        save(items)
    }
}
