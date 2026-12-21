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


/// Step 1 of the quick start (and the sheet shown at launch while no folder is chosen):
/// choose the folder where the app stores papers.
struct FolderStep: View {
    @Environment(Library.self) private var library

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: library.hasFolder ? "checkmark.circle.fill" : "folder.badge.plus")
                .font(.title3)
                .foregroundStyle(library.hasFolder ? Color.green : Color.accentColor)
                .frame(width: 26)
            VStack(alignment: .leading, spacing: 6) {
                Text("1. Choose a folder for your papers").font(.headline)
                Text(md("Your saved papers, label folders, notes and citations are stored **in this folder**. A synced folder (iCloud Drive, Google Drive) works well. You can change it later in Settings → Downloads."))
                    .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                HStack {
                    Button(library.hasFolder ? "Change…" : "Choose Folder…") { library.chooseFolder() }
                    if library.hasFolder {
                        Text(library.downloadFolder.path(percentEncoded: false))
                            .font(.caption).foregroundStyle(.secondary)
                            .lineLimit(1).truncationMode(.middle)
                    }
                }
            }
        }
        .padding(12)
        .background(.quaternary.opacity(0.5), in: RoundedRectangle(cornerRadius: 8))
    }
}

/// Shown at launch when the quick start was already dismissed but no folder has been chosen.
struct ChooseFolderSheet: View {
    @Environment(Library.self) private var library
    let onClose: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Where should Weekly Papers keep your papers?").font(.title2.weight(.semibold))
            FolderStep()
            HStack {
                Spacer()
                Button("Later", action: onClose)
                Button("Done", action: onClose)
                    .buttonStyle(.borderedProminent)
                    .keyboardShortcut(.defaultAction)
                    .disabled(!library.hasFolder)
            }
            Text("Until you choose one, PDFs you open are kept inside the app, and Save file asks for the folder.")
                .font(.caption).foregroundStyle(.secondary)
        }
        .padding(24)
        .frame(width: 520)
    }
}

/// Which Settings tab is showing (remembered, and set by the quick start's links).
enum SettingsTab: String {
    case data, downloads, filters, pubmed, people, email, widget, appearance, sync, guide
    static let key = "settingsTab"
}
