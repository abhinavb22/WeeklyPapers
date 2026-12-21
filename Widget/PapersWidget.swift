import WidgetKit
import SwiftUI
import AppIntents

// MARK: - Timeline

struct PaperEntry: TimelineEntry {
    let date: Date
    let snapshot: WidgetSnapshot?
    let index: Int

    var paper: WidgetPaper? {
        guard let papers = snapshot?.papers, !papers.isEmpty else { return nil }
        return papers[index % papers.count]
    }
    var count: Int { snapshot?.papers.count ?? 0 }
}

struct Provider: TimelineProvider {
    func placeholder(in context: Context) -> PaperEntry {
        PaperEntry(date: .now, snapshot: .sample, index: 0)
    }

    func getSnapshot(in context: Context, completion: @escaping (PaperEntry) -> Void) {
        let snap = WidgetSnapshot.load() ?? .sample
        completion(PaperEntry(date: .now, snapshot: snap, index: Rotation.index(at: .now, count: snap.papers.count)))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<PaperEntry>) -> Void) {
        guard let snap = WidgetSnapshot.load(), !snap.papers.isEmpty else {
            completion(Timeline(entries: [PaperEntry(date: .now, snapshot: nil, index: 0)], policy: .after(.now.addingTimeInterval(3600))))
            return
        }
        let count = snap.papers.count
        let now = Date.now
        var entries = [PaperEntry(date: now, snapshot: snap, index: Rotation.index(at: now, count: count))]
        var next = Rotation.nextBoundary(after: now)
        for _ in 0..<min(count, 24) {
            entries.append(PaperEntry(date: next, snapshot: snap, index: Rotation.index(at: next, count: count)))
            next = next.addingTimeInterval(Rotation.interval)
        }
        completion(Timeline(entries: entries, policy: .atEnd))
    }
}

/// Which paper to show at a given time: the one the user last stepped to, advanced by one
/// for every rotation interval since then. Stays consistent across timeline reloads.
enum Rotation {
    static var interval: TimeInterval {
        let minutes = AppGroup.defaults.integer(forKey: AppGroup.Key.rotationMinutes)
        return TimeInterval(max(15, minutes > 0 ? minutes : 30) * 60)
    }

    static var anchor: Date {
        AppGroup.defaults.object(forKey: AppGroup.Key.widgetAnchor) as? Date ?? Date(timeIntervalSince1970: 0)
    }

    static func index(at date: Date, count: Int) -> Int {
        guard count > 0 else { return 0 }
        let slots = Int(floor(date.timeIntervalSince(anchor) / interval))
        let base = AppGroup.defaults.integer(forKey: AppGroup.Key.widgetIndex)
        return ((base + slots) % count + count) % count
    }

    static func nextBoundary(after date: Date) -> Date {
        let slots = floor(date.timeIntervalSince(anchor) / interval) + 1
        return anchor.addingTimeInterval(slots * interval)
    }
}

// MARK: - Arrow buttons

struct StepPaperIntent: AppIntent {
    static let title: LocalizedStringResource = "Show Another Paper"
    static let isDiscoverable = false

    @Parameter(title: "Current index") var from: Int
    @Parameter(title: "Step") var step: Int

    init() {}
    init(from: Int, step: Int) {
        self.from = from
        self.step = step
    }

    func perform() async throws -> some IntentResult {
        AppGroup.defaults.set(from + step, forKey: AppGroup.Key.widgetIndex)
        AppGroup.defaults.set(Date.now, forKey: AppGroup.Key.widgetAnchor)
        return .result()
    }
}

// MARK: - Views

struct PapersWidgetView: View {
    @Environment(\.widgetFamily) private var family
    @Environment(\.colorScheme) private var colorScheme
    let entry: PaperEntry

    var body: some View {
        Group {
            if let paper = entry.paper, let snap = entry.snapshot {
                card(paper, snap)
                    .widgetURL(DeepLink.url(for: paper.id))
            } else {
                VStack(alignment: .leading, spacing: 6) {
                    header(journal: "Weekly Papers", type: nil, date: nil)
                    Spacer()
                    Text("Open Weekly Papers to load this week's issue.")
                        .font(.system(size: 13.5))
                        .foregroundStyle(.primary)
                }
            }
        }
        // The standard widget background (light or dark with the system), plus the black border.
        .containerBackground(for: .widget) {
            ZStack {
                Rectangle().fill(.background)
                ContainerRelativeShape()
                    .strokeBorder(Color.black, lineWidth: 4)
            }
        }
    }

    /// Laid out like a paper row in the app: coloured journal name and a neutral type pill, then the
    /// title (Charter), then the summary. The first line is red; title and summary in the primary text colour.
    private func card(_ paper: WidgetPaper, _ snap: WidgetSnapshot) -> some View {
        VStack(alignment: .leading, spacing: family == .systemSmall ? 4 : 6) {
            header(journal: paper.journal ?? snap.journal, type: paper.typeLabel,
                   date: family == .systemSmall ? nil : (paper.issueDate ?? snap.issueDate))

            Text(paper.title)
                .font(.custom("Charter", size: family == .systemLarge ? 20 : (family == .systemSmall ? 15 : 16.5)))
                .foregroundStyle(.primary)
                .lineLimit(family == .systemSmall ? 5 : (family == .systemLarge ? 4 : 2))
                .fixedSize(horizontal: false, vertical: true)

            if family != .systemSmall, !paper.summary.isEmpty {
                HStack(alignment: .firstTextBaseline, spacing: 3) {
                    if paper.isAISummary {
                        Image(systemName: "sparkles").font(.system(size: 10.5)).foregroundStyle(.primary)
                    }
                    Text(paper.summary)
                        .font(.system(size: family == .systemLarge ? 14 : 12.5))
                        // The app's abstract grey (Palette.abstract): #A6ACB8 in dark mode, #4A505C in light.
                        .foregroundStyle(Color(red: colorScheme == .dark ? 0xA6 / 255.0 : 0x4A / 255.0,
                                               green: colorScheme == .dark ? 0xAC / 255.0 : 0x50 / 255.0,
                                               blue: colorScheme == .dark ? 0xB8 / 255.0 : 0x5C / 255.0))
                        .lineSpacing(2)
                        .lineLimit(family == .systemLarge ? 8 : 2)
                }
            }

            Spacer(minLength: 0)
            footer(snap)
        }
    }

    private func header(journal: String, type: String?, date: String?) -> some View {
        HStack(spacing: 6) {
            // The whole first line (journal, type pill, date) in red.
            Text(journal)
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Color.red)
                .lineLimit(1)
            if let type, !type.isEmpty {
                Text(type)
                    .font(.system(size: 10, weight: .semibold))
                    .padding(.horizontal, 6).padding(.vertical, 1.5)
                    .background(Color.red.opacity(0.15), in: Capsule())
                    .foregroundStyle(Color.red)
                    .lineLimit(1)
            }
            Spacer(minLength: 0)
            if let date {
                Text(date).font(.system(size: 10.5).monospacedDigit()).foregroundStyle(Color.red)
            }
        }
    }

    private func footer(_ snap: WidgetSnapshot) -> some View {
        HStack(spacing: 6) {
            if family != .systemSmall {
                Text(snap.sourceLabel).font(.system(size: 10.5)).foregroundStyle(.primary).lineLimit(1)
            }
            Spacer(minLength: 0)
            Button(intent: StepPaperIntent(from: entry.index, step: -1)) {
                Image(systemName: "chevron.left")
            }
            Text("\(entry.index + 1)/\(entry.count)")
                .font(.system(size: 10.5).monospacedDigit())
                .foregroundStyle(.primary)
            Button(intent: StepPaperIntent(from: entry.index, step: 1)) {
                Image(systemName: "chevron.right")
            }
        }
        .buttonStyle(.plain)
        .font(.system(size: 12.5, weight: .semibold))
    }
}

/// The app's journal colours (Nature green, Science raspberry pink, Cell blue, bioRxiv rose, medRxiv ochre, arXiv plum, others teal).
enum JournalColor {
    static func forName(_ name: String, dark: Bool) -> Color {
        let n = name.lowercased()
        let hex: (UInt32, UInt32) =
            n.hasPrefix("nature") ? (0x3E8A52, 0x8FCB9B) :
            n.hasPrefix("science") ? (0xB0467A, 0xE893BA) :
            n.hasPrefix("cell") ? (0x2F6FAE, 0x7FB2E5) :
            n.contains("biorxiv") ? (0xA85A4A, 0xD99A8C) :
            n.contains("medrxiv") ? (0x8A6D1F, 0xD4BC6A) :
            n.contains("arxiv") ? (0x7A5AA6, 0xB7A0DD) : (0x2B8C86, 0x7FCFC9)
        let v = dark ? hex.1 : hex.0
        return Color(red: Double((v >> 16) & 0xFF) / 255, green: Double((v >> 8) & 0xFF) / 255, blue: Double(v & 0xFF) / 255)
    }
}

// MARK: - Widget

struct PapersWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: AppGroup.widgetKind, provider: Provider()) { entry in
            PapersWidgetView(entry: entry)
        }
        .configurationDisplayName("Weekly Papers")
        .description("Steps through this week's papers and news from Nature, Science and Cell.")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
    }
}

@main
struct PapersWidgetBundle: WidgetBundle {
    @WidgetBundleBuilder
    var body: some Widget {
        PapersWidget()
        ReadingListWidget()
    }
}
