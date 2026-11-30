import WidgetKit
import SwiftUI
import AppIntents

// MARK: - Timeline

struct ReadingEntry: TimelineEntry {
    let date: Date
    let items: [ReadingItem]    // the first unread papers, in your order
    let unreadCount: Int
}

struct ReadingProvider: TimelineProvider {
    static let shown = 5

    func placeholder(in context: Context) -> ReadingEntry {
        ReadingEntry(date: .now, items: [
            ReadingItem(id: "a", title: "Mitochondrial ATP promotes T cell differentiation", journal: "Cell", date: "2026-09-11"),
            ReadingItem(id: "b", title: "MCT1-dependent mitochondrial lactate import sustains cardiac metabolism", journal: "Nature", date: "2026-11-25"),
            ReadingItem(id: "c", title: "Reliable identification of homodimers using AlphaFold", journal: "Protein Sci", date: "2026-12-01"),
        ], unreadCount: 3)
    }

    func getSnapshot(in context: Context, completion: @escaping (ReadingEntry) -> Void) {
        let entry = current()
        completion(entry.items.isEmpty && context.isPreview ? placeholder(in: context) : entry)
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<ReadingEntry>) -> Void) {
        // The app and the tick circles reload this whenever the list changes.
        completion(Timeline(entries: [current()], policy: .never))
    }

    private func current() -> ReadingEntry {
        let unread = ReadingList.load().filter { !$0.read }
        return ReadingEntry(date: .now, items: Array(unread.prefix(Self.shown)), unreadCount: unread.count)
    }
}

// MARK: - Tick circle

struct ToggleReadIntent: AppIntent {
    static let title: LocalizedStringResource = "Mark Paper as Read"
    static let isDiscoverable = false

    @Parameter(title: "Paper") var paperID: String

    init() {}
    init(paperID: String) { self.paperID = paperID }

    func perform() async throws -> some IntentResult {
        ReadingList.toggleRead(paperID)
        return .result()
    }
}

// MARK: - Views

struct ReadingListWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let entry: ReadingEntry

    private var rows: Int { family == .systemSmall ? 3 : ReadingProvider.shown }

    var body: some View {
        VStack(alignment: .leading, spacing: family == .systemLarge ? 8 : 5) {
            HStack {
                Label("My reading list", systemImage: "checklist")
                    .font(.system(size: 11.5, weight: .bold))
                    .foregroundStyle(.red)
                    .lineLimit(1)
                Spacer(minLength: 0)
                Text("\(entry.unreadCount)")
                    .font(.system(size: family == .systemSmall ? 16 : 18, weight: .bold).monospacedDigit())
                    .foregroundStyle(.primary)
            }
            if entry.items.isEmpty {
                Spacer()
                Text("Nothing to read. Add papers from Collections in Weekly Papers.")
                    .font(.system(size: 11))
                    .foregroundStyle(.secondary)
                Spacer()
            } else {
                ForEach(entry.items.prefix(rows)) { item in
                    row(item)
                    if item.id != entry.items.prefix(rows).last?.id { Divider().padding(.leading, 26) }
                }
                Spacer(minLength: 0)
                if entry.unreadCount > rows {
                    Text("+\(entry.unreadCount - rows) more")
                        .font(.system(size: 9.5)).foregroundStyle(.secondary)
                }
            }
        }
        .containerBackground(.background, for: .widget)
        // Clicking outside a title (header, footer, empty space) opens the reading list in the app.
        // Small widgets can't have separate links, so the whole widget opens the reading list there.
        .widgetURL(DeepLink.readingListURL)
    }

    private func row(_ item: ReadingItem) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Button(intent: ToggleReadIntent(paperID: item.id)) {
                Image(systemName: "circle")
                    .font(.system(size: 13))
                    .foregroundStyle(.secondary)
            }
            .buttonStyle(.plain)
            Link(destination: DeepLink.url(for: item.id)) {
                VStack(alignment: .leading, spacing: 1) {
                    Text(item.title)
                        .font(.system(size: family == .systemLarge ? 12.5 : 11, weight: .medium))
                        .foregroundStyle(.primary)
                        .lineLimit(family == .systemLarge ? 2 : 1)
                    if family == .systemLarge {
                        Text(item.journal).font(.system(size: 9.5)).foregroundStyle(.secondary).lineLimit(1)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }
}

// MARK: - Widget

struct ReadingListWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: ReadingList.widgetKind, provider: ReadingProvider()) { entry in
            ReadingListWidgetView(entry: entry)
        }
        .configurationDisplayName("My Reading List")
        .description("Your next papers to read. Tick one off when you've read it; click a title to open its PDF.")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
    }
}
