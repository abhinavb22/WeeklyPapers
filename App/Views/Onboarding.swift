import SwiftUI

/// First-launch onboarding (and Help → Quick Start): four short pages with pictures instead of a wall
/// of text. Only what's needed to get going: the folder, what to follow, and the three things you'll
/// do most. Everything else (Springer key, library access, people, widgets) is offered as optional
/// extras at the end and lives in Settings and the Guide.
struct OnboardingView: View {
    @Environment(Library.self) private var library
    private let openSettings = SettingsOpener()
    #if os(iOS)
    @State private var showSettings = false
    #endif
    let onClose: () -> Void

    private enum Page: Int, CaseIterable { case welcome, folder, follow, ready }
    @State private var page = Page.welcome
    @State private var forward = true

    var body: some View {
        VStack(spacing: 0) {
            ZStack {
                switch page {
                case .welcome: WelcomePage()
                case .folder: FolderPage()
                case .follow: FollowPage()
                case .ready: ReadyPage(openSettingsTab: openSettingsTab)
                }
            }
            .id(page)
            .transition(.asymmetric(insertion: .move(edge: forward ? .trailing : .leading).combined(with: .opacity),
                                    removal: .move(edge: forward ? .leading : .trailing).combined(with: .opacity)))
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .clipped()

            Divider()
            HStack {
                if page != .welcome {
                    Button("Back") { go(to: Page(rawValue: page.rawValue - 1)!) }
                } else {
                    Button("Skip") { onClose() }
                        .linkButton()
                        .disabled(!library.hasFolder)
                        .help(library.hasFolder ? "Close the welcome" : "Choose a folder first (next page)")
                }
                Spacer()
                PageDots(count: Page.allCases.count, current: page.rawValue)
                Spacer()
                if page == .ready {
                    Button("Start Using Weekly Papers", action: onClose)
                        .buttonStyle(.borderedProminent)
                        .keyboardShortcut(.defaultAction)
                } else {
                    Button(page == .folder && !library.hasFolder ? "Choose a Folder First" : "Continue") {
                        go(to: Page(rawValue: page.rawValue + 1)!)
                    }
                    .buttonStyle(.borderedProminent)
                    .keyboardShortcut(.defaultAction)
                    .disabled(page == .folder && !library.hasFolder)
                }
            }
            .padding(.horizontal, 20)
            .padding(.vertical, 14)
        }
        #if os(macOS)
        .frame(width: 640, height: 540)
        #else
        .frame(minWidth: 540, idealWidth: 640, minHeight: 500, idealHeight: 560)
        .sheet(isPresented: $showSettings) { SettingsSheet() }
        #endif
    }

    private func go(to p: Page) {
        forward = p.rawValue > page.rawValue
        withAnimation(.snappy(duration: 0.3)) { page = p }
    }

    private func openSettingsTab(_ tab: SettingsTab) {
        #if os(macOS)
        openSettings(tab)
        #else
        UserDefaults.standard.set(tab.rawValue, forKey: SettingsTab.key)
        showSettings = true   // over the welcome sheet (the main window can't show a second sheet)
        #endif
    }
}

private struct PageDots: View {
    let count: Int, current: Int
    var body: some View {
        HStack(spacing: 7) {
            ForEach(0..<count, id: \.self) { i in
                Capsule()
                    .fill(i == current ? Color.accentColor : Color.secondary.opacity(0.3))
                    .frame(width: i == current ? 18 : 7, height: 7)
            }
        }
        .animation(.snappy, value: current)
    }
}

// MARK: - Pages

/// A big rounded tile with a symbol, used as each page's picture.
private struct Hero: View {
    let symbol: String
    let colors: [Color]
    var size: CGFloat = 84
    var body: some View {
        RoundedRectangle(cornerRadius: size * 0.26, style: .continuous)
            .fill(LinearGradient(colors: colors, startPoint: .topLeading, endPoint: .bottomTrailing))
            .frame(width: size, height: size)
            .overlay(Image(systemName: symbol).font(.system(size: size * 0.44, weight: .semibold)).foregroundStyle(.white))
            .shadow(color: colors.last!.opacity(0.35), radius: 10, y: 5)
    }
}

private struct PageTitle: View {
    let title: String, subtitle: String
    var body: some View {
        VStack(spacing: 6) {
            Text(title).font(.title.weight(.semibold))
            Text(subtitle).font(.title3).foregroundStyle(.secondary).multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}

private struct WelcomePage: View {
    var body: some View {
        VStack(spacing: 22) {
            Platform.appIcon.resizable().frame(width: 96, height: 96)
            PageTitle(title: "Welcome to Weekly Papers",
                      subtitle: "Keep up with the literature without the noise.")
            HStack(spacing: 14) {
                FeatureTile(symbol: "newspaper.fill", colors: [.blue, .indigo], title: "Every week",
                            text: "Nature, Science and Cell (more fields in Settings), plus PubMed, bioRxiv, medRxiv and arXiv on your topics.")
                FeatureTile(symbol: "bookmark.fill", colors: [.orange, .pink], title: "Your collection",
                            text: "Keep the papers that matter, with labels.")
                FeatureTile(symbol: "highlighter", colors: [.green, .teal], title: "Read & annotate",
                            text: "Highlights, comments and Markdown notes.")
            }
        }
        .padding(32)
    }
}

private struct FeatureTile: View {
    let symbol: String, colors: [Color], title: String, text: String
    var body: some View {
        VStack(spacing: 10) {
            Hero(symbol: symbol, colors: colors, size: 48)
            Text(title).font(.headline)
            Text(text).font(.callout).foregroundStyle(.secondary).multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .padding(14)
        .background(.quaternary.opacity(0.4), in: RoundedRectangle(cornerRadius: 12))
    }
}

private struct FolderPage: View {
    @Environment(Library.self) private var library
    var body: some View {
        VStack(spacing: 22) {
            Hero(symbol: library.hasFolder ? "checkmark" : "folder.fill",
                 colors: library.hasFolder ? [.green, .mint] : [.blue, .cyan])
            PageTitle(title: "Pick a home for your papers",
                      subtitle: "PDFs, notes and labels are kept as ordinary files in one folder you choose.")
            VStack(spacing: 10) {
                Button(library.hasFolder ? "Choose a Different Folder…" : "Choose Folder…") { library.chooseFolder() }
                    .controlSize(.large)
                if library.hasFolder {
                    Label(library.downloadFolder.path(percentEncoded: false), systemImage: "folder")
                        .font(.callout).foregroundStyle(.secondary)
                        .lineLimit(1).truncationMode(.middle)
                        .frame(maxWidth: 460)
                }
            }
            Label("Using a Mac and an iPad, or two Macs? Choose a folder in iCloud Drive and turn on sync later.", systemImage: "arrow.triangle.2.circlepath")
                .font(.caption).foregroundStyle(.secondary)
        }
        .padding(32)
    }
}

private struct FollowPage: View {
    @Environment(Library.self) private var library
    @State private var draft = ""
    /// The field picked here (remembered, so Quick Start shows it again). Empty until chosen.
    @AppStorage("researchField") private var field = ""

    private var chosen: JournalField? { JournalField(rawValue: field) }
    /// Cards: the field's starter journals, or Nature, Science and Cell before a field is chosen.
    private var cards: [JournalID] { chosen?.starterJournals ?? JournalID.flagship }

    var body: some View {
        @Bindable var settings = library.settings
        VStack(spacing: 16) {
            PageTitle(title: "What do you want to follow?",
                      subtitle: "Pick your field for a few go-to journals, and add some topics. You can change these any time.")
            HStack {
                Text("Your field").font(.headline)
                Picker("Your field", selection: Binding(get: { field }, set: { pick($0) })) {
                    if chosen == nil { Text("Choose…").tag("") }
                    ForEach(JournalField.questionOrder) { f in Text(f.question).tag(f.rawValue) }
                }
                .labelsHidden()
                .fixedSize()
                Spacer()
            }
            HStack(spacing: 10) {
                ForEach(cards, id: \.self) { j in
                    JournalCard(journal: j, on: Binding(
                        get: { settings.enabledJournals.contains(j) },
                        set: { if $0 { settings.enabledJournals.insert(j) } else { settings.enabledJournals.remove(j) } }))
                }
            }
            Text("Journals from every field are in Settings → Data → Weekly Journals.")
                .font(.caption).foregroundStyle(.secondary)
            VStack(alignment: .leading, spacing: 10) {
                Text("Topics").font(.headline)
                FlowChips(topics: settings.topics) { t in settings.topics.removeAll { $0.id == t.id } }
                HStack {
                    TextField("Add a topic, e.g. CRISPR or sleep", text: $draft)
                        .textFieldStyle(.roundedBorder)
                        .onSubmit(add)
                    Button("Add", action: add).disabled(draft.trimmingCharacters(in: .whitespaces).isEmpty)
                }
                Text("Topics find matching papers in PubMed, bioRxiv, medRxiv and arXiv every week. Add more keywords to a topic later in Settings → Filters.")
                    .font(.caption).foregroundStyle(.secondary)
            }
            .padding(14)
            .background(.quaternary.opacity(0.4), in: RoundedRectangle(cornerRadius: 12))
        }
        .padding(.horizontal, 32).padding(.vertical, 24)
    }

    private func add() {
        let name = draft.trimmingCharacters(in: .whitespaces)
        guard !name.isEmpty else { return }
        library.settings.topics.append(TopicGroup(name: name, keywords: name))
        draft = ""
    }

    /// Choosing a field ticks its starter journals (and only those).
    private func pick(_ raw: String) {
        guard let f = JournalField(rawValue: raw) else { return }
        field = raw
        library.settings.enabledJournals = Set(f.starterJournals)
    }
}

private struct JournalCard: View {
    let journal: JournalID
    @Binding var on: Bool
    private var schedule: String {
        switch journal {
        case .science: "Thursdays"
        case .nature, .cell: "Wednesdays"
        default: journal.isWeekly ? "Weekly" : "Monthly"
        }
    }

    var body: some View {
        Button { on.toggle() } label: {
            VStack(spacing: 8) {
                Image(systemName: on ? "checkmark.circle.fill" : "circle")
                    .font(.title2).foregroundStyle(on ? Color.accentColor : .secondary)
                Text(journal.name).font(Palette.titleFont(15))
                    .multilineTextAlignment(.center).lineLimit(2).minimumScaleFactor(0.85)
                Text(schedule).font(.caption).foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 14)
            .background(on ? Color.accentColor.opacity(0.1) : Color.secondary.opacity(0.06), in: RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(on ? Color.accentColor : .secondary.opacity(0.2), lineWidth: on ? 2 : 1))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

/// Topic names as removable chips, wrapping onto new lines.
private struct FlowChips: View {
    let topics: [TopicGroup]
    let remove: (TopicGroup) -> Void
    var body: some View {
        if topics.isEmpty {
            Text("No topics yet.").font(.callout).foregroundStyle(.secondary)
        } else {
            FlowLayout(spacing: 6) {
                ForEach(topics) { t in
                    HStack(spacing: 4) {
                        Text(t.name)
                        Button { remove(t) } label: { Image(systemName: "xmark").font(.caption2.weight(.bold)) }
                            .buttonStyle(.plain).foregroundStyle(.secondary)
                            .help("Remove \(t.name)")
                    }
                    .font(.callout)
                    .padding(.horizontal, 10).padding(.vertical, 4)
                    .background(Color.accentColor.opacity(0.12), in: Capsule())
                }
            }
        }
    }
}

/// Lays children out left to right at their natural size, wrapping to a new line when the row is
/// full (rather than squeezing them). Items in a line are centred on each other; one wider than the
/// whole width is shrunk to fit.
struct FlowLayout: Layout {
    var spacing: CGFloat = 6
    var lineSpacing: CGFloat? = nil

    private struct Line { var items: [(index: Int, size: CGSize)] = []; var height: CGFloat = 0 }

    private func lines(_ subviews: Subviews, width: CGFloat) -> [Line] {
        var out = [Line()], x: CGFloat = 0
        for (i, s) in subviews.enumerated() {
            var size = s.sizeThatFits(.unspecified)
            if size.width > width { size = s.sizeThatFits(ProposedViewSize(width: width, height: nil)) }
            if x > 0, x + size.width > width { out.append(Line()); x = 0 }
            out[out.count - 1].items.append((i, size))
            out[out.count - 1].height = max(out[out.count - 1].height, size.height)
            x += size.width + spacing
        }
        return out
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? 500
        let ls = lines(subviews, width: width)
        let height = ls.map(\.height).reduce(0, +) + CGFloat(max(ls.count - 1, 0)) * (lineSpacing ?? spacing)
        let used = ls.map { l in l.items.map(\.size.width).reduce(0, +) + CGFloat(max(l.items.count - 1, 0)) * spacing }.max() ?? 0
        return CGSize(width: proposal.width == nil ? used : width, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var y = bounds.minY
        for line in lines(subviews, width: bounds.width) {
            var x = bounds.minX
            for item in line.items {
                subviews[item.index].place(at: CGPoint(x: x, y: y + (line.height - item.size.height) / 2),
                                           proposal: ProposedViewSize(item.size))
                x += item.size.width + spacing
            }
            y += line.height + (lineSpacing ?? spacing)
        }
    }
}

private struct ReadyPage: View {
    let openSettingsTab: (SettingsTab) -> Void

    var body: some View {
        VStack(spacing: 20) {
            PageTitle(title: "You're ready", subtitle: "Three things you'll do most:")
            HStack(spacing: 12) {
                HowTo(symbol: "bookmark.fill", colors: [.orange, .pink], title: "Keep",
                      text: "Click the bookmark next to a paper to add it to Collections.")
                HowTo(symbol: "doc.text.fill", colors: [.blue, .indigo], title: "Read",
                      text: "Click a title to open the PDF. Save File keeps it in your folder.")
                HowTo(symbol: "questionmark.circle.fill", colors: [.purple, .indigo], title: "Get a tour",
                      text: "Click ? at the top of a page for a quick tour of it.")
            }
            VStack(spacing: 8) {
                Text("Optional, any time later").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                HStack(spacing: 8) {
                    Extra(title: "Nature abstracts", symbol: "key") { openSettingsTab(.data) }
                        .help("A free Springer Nature key adds Nature's abstracts (Settings → Data)")
                    Extra(title: "Library access", symbol: "building.columns") { openSettingsTab(.downloads) }
                        .help("Your library's proxy, for paywalled PDFs (Settings → Downloads)")
                    Extra(title: "Follow people", symbol: "person.2") { openSettingsTab(.people) }
                    Extra(title: "Widgets", symbol: "rectangle.on.rectangle") { openSettingsTab(.widget) }
                }
            }
        }
        .padding(.horizontal, 28).padding(.vertical, 24)
    }
}

private struct HowTo: View {
    let symbol: String, colors: [Color], title: String, text: String
    var body: some View {
        VStack(spacing: 10) {
            Hero(symbol: symbol, colors: colors, size: 46)
            Text(title).font(.headline)
            Text(text).font(.callout).foregroundStyle(.secondary).multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .padding(14)
        .background(.quaternary.opacity(0.4), in: RoundedRectangle(cornerRadius: 12))
    }
}

private struct Extra: View {
    let title: String, symbol: String, action: () -> Void
    var body: some View {
        Button(action: action) { Label(title, systemImage: symbol).font(.callout) }
            .buttonStyle(.bordered)
            .controlSize(.small)
    }
}
