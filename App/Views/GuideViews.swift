import SwiftUI

/// **bold** and *italic* in guide text.
private func md(_ s: String) -> AttributedString {
    (try? AttributedString(markdown: s, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(s)
}

/// Settings → Guide: topics on the left, the chosen one on the right.
struct GuideSettings: View {
    @AppStorage("guideTopic") private var topicID = Guide.topics[0].id

    var body: some View {
        HStack(spacing: 0) {
            List(Guide.topics, selection: Binding(get: { topicID }, set: { if let id = $0 { topicID = id } })) { t in
                Label(t.title, systemImage: t.symbol).tag(t.id)
            }
            .listStyle(.sidebar)
            .frame(width: 175)
            Divider()
            ScrollView {
                if let t = Guide.topics.first(where: { $0.id == topicID }) {
                    GuideTopicView(topic: t).padding(20)
                }
            }
            .id(topicID)   // start each topic at the top
        }
    }
}

private struct GuideTopicView: View {
    let topic: GuideTopic

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Label(topic.title, systemImage: topic.symbol).font(.title2.weight(.semibold))
            Text(md(topic.intro)).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            ForEach(topic.sections, id: \.self) { section in
                VStack(alignment: .leading, spacing: 6) {
                    Text(section.heading).font(.headline)
                    ForEach(section.points, id: \.self) { p in
                        HStack(alignment: .firstTextBaseline, spacing: 8) {
                            Text("•").foregroundStyle(.secondary)
                            Text(md(p)).fixedSize(horizontal: false, vertical: true)
                        }
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .textSelection(.enabled)
    }
}

/// The first-launch quick start (also Help → Quick Start). Ends with a link to the full guide.
struct QuickStartSheet: View {
    @Environment(\.openSettings) private var openSettings
    @AppStorage(SettingsTab.key) private var settingsTab = SettingsTab.data
    let onClose: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 4) {
                Text("Welcome to Weekly Papers").font(.title2.weight(.semibold))
                Text("A few minutes of setup and you're ready. Everything here can be changed later in Settings (⌘,).")
                    .foregroundStyle(.secondary)
            }
            VStack(alignment: .leading, spacing: 12) {
                ForEach(Array(Guide.quickStart.enumerated()), id: \.offset) { i, step in
                    HStack(alignment: .top, spacing: 12) {
                        Image(systemName: step.symbol)
                            .font(.title3)
                            .foregroundStyle(Color.accentColor)
                            .frame(width: 26)
                        VStack(alignment: .leading, spacing: 2) {
                            Text("\(i + 1). \(step.title)").font(.headline)
                            Text(md(step.text)).font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                        }
                    }
                }
            }
            Divider()
            Text(md("Then: **bookmark** papers to keep them in Collections, click a title to read, and **Save file** to keep the PDF."))
                .font(.callout)
            HStack {
                Button {
                    settingsTab = .guide
                    openSettings()
                    onClose()
                } label: {
                    Label("Full guide: Settings → Guide", systemImage: "book")
                }
                .buttonStyle(.link)
                Spacer()
                Button("Open Settings") {
                    settingsTab = .data
                    openSettings()
                    onClose()
                }
                Button("Start Using Weekly Papers", action: onClose)
                    .buttonStyle(.borderedProminent)
                    .keyboardShortcut(.defaultAction)
            }
        }
        .padding(24)
        .frame(width: 560)
    }
}

/// Which Settings tab is showing (remembered, and set by the quick start's links).
enum SettingsTab: String {
    case data, downloads, filters, pubmed, people, widget, appearance, guide
    static let key = "settingsTab"
}
