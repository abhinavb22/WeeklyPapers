import WidgetKit
import SwiftUI
import AppIntents

// MARK: - Timeline

struct ReadingEntry: TimelineEntry {
    let date: Date
    let items: [ReadingItem]    // the first unread papers, in your order
    let unreadCount: Int
    var label: String? = nil    // showing only papers with this label
}

/// A label to pick in the widget's settings.
struct ReadingLabelEntity: AppEntity {
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Label"
    static let defaultQuery = ReadingLabelQuery()
    let id: String
    var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(id)") }
}

struct ReadingLabelQuery: EntityQuery {
    func entities(for identifiers: [String]) async throws -> [ReadingLabelEntity] {
        let labels = Set(ReadingList.loadLabels())
        return identifiers.filter(labels.contains).map(ReadingLabelEntity.init(id:))
    }
    func suggestedEntities() async throws -> [ReadingLabelEntity] {
        ReadingList.loadLabels().map(ReadingLabelEntity.init(id:))
    }
}

/// Edit Widget: show the top papers of the whole list, or only those with one label.
struct ReadingListConfiguration: WidgetConfigurationIntent {
    static let title: LocalizedStringResource = "My Reading List"
    static let description = IntentDescription("Choose which papers the widget shows.")

    @Parameter(title: "Label", description: "Only papers with this label. Leave empty for all papers.")
    var label: ReadingLabelEntity?

    init() {}
}

struct ReadingProvider: AppIntentTimelineProvider {
    static let shown = 5

    func placeholder(in context: Context) -> ReadingEntry {
        ReadingEntry(date: .now, items: [
            ReadingItem(id: "a", title: "Mitochondrial ATP promotes T cell differentiation", journal: "Cell", date: "2026-09-11"),
            ReadingItem(id: "b", title: "MCT1-dependent mitochondrial lactate import sustains cardiac metabolism", journal: "Nature", date: "2026-11-25"),
            ReadingItem(id: "c", title: "Reliable identification of homodimers using AlphaFold", journal: "Protein Sci", date: "2026-12-01"),
        ], unreadCount: 3)
    }

    func snapshot(for configuration: ReadingListConfiguration, in context: Context) async -> ReadingEntry {
        let entry = current(configuration)
        return entry.items.isEmpty && context.isPreview ? placeholder(in: context) : entry
    }

    func timeline(for configuration: ReadingListConfiguration, in context: Context) async -> Timeline<ReadingEntry> {
        // The app and the tick circles reload this whenever the list changes.
        Timeline(entries: [current(configuration)], policy: .never)
    }

    private func current(_ configuration: ReadingListConfiguration) -> ReadingEntry {
        let label = configuration.label?.id
        let unread = ReadingList.load().filter { !$0.read && (label == nil || ($0.labels ?? []).contains(label!)) }
        return ReadingEntry(date: .now, items: Array(unread.prefix(Self.shown)), unreadCount: unread.count, label: label)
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
                Label(entry.label ?? "My reading list", systemImage: entry.label == nil ? "checklist" : "tag")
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
                Text(entry.label == nil ? "Nothing to read. Add papers from Collections in Weekly Papers."
                                        : "Nothing to read with the label “\(entry.label!)”.")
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
        AppIntentConfiguration(kind: ReadingList.widgetKind, intent: ReadingListConfiguration.self, provider: ReadingProvider()) { entry in
            ReadingListWidgetView(entry: entry)
        }
        .configurationDisplayName("My Reading List")
        .description("Your next papers to read, from the whole list or one label (Edit Widget). Tick one off when you've read it; click a title to open its PDF.")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
    }
}
