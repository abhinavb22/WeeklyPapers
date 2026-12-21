import SwiftUI

/// Settings → Sync: keep this Mac or iPad in step with your other devices through the folder.
struct SyncSettings: View {
    @Environment(Library.self) private var library
    @AppStorage("guideTopic") private var guideTopic = Guide.topics[0].id
    @AppStorage(SettingsTab.key) private var tab = SettingsTab.sync

    var body: some View {
        Form {
            Section {
                Toggle("Sync this \(Platform.deviceKind) through my folder", isOn: Binding(get: { library.syncEnabled },
                                                                       set: { library.setSyncEnabled($0) }))
                    .disabled(!library.hasFolder)
            }

            Section("Folder") {
                LabeledContent("Folder") {
                    Text(library.hasFolder ? library.downloadFolder.path(percentEncoded: false) : "Not chosen yet")
                        .lineLimit(1).truncationMode(.middle).textSelection(.enabled)
                }
                if library.hasFolder {
                    if let service = library.folderSyncService {
                        Label("In \(service)", systemImage: "checkmark.icloud").foregroundStyle(.green)
                    } else {
                        Label {
                            Text("Not in a cloud folder.")
                                .fixedSize(horizontal: false, vertical: true)
                        } icon: { Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(.orange) }
                        .font(.caption)
                    }
                } else {
                    Text("Choose a folder in Downloads first.").font(.caption).foregroundStyle(.secondary)
                }
            }

            if library.syncEnabled {
                Section("Devices") {
                    LabeledContent("This \(Platform.deviceKind)", value: Library.syncDeviceName)
                    if library.syncPeers.isEmpty {
                        Text("No other device yet.")
                            .font(.caption).foregroundStyle(.secondary)
                    }
                    ForEach(library.syncPeers) { peer in
                        LabeledContent(peer.name) {
                            HStack(spacing: 8) {
                                Text(peer.updated.timeIntervalSince1970 > 1 ? "changed \(peer.updated.formatted(.relative(presentation: .named)))" : "joined")
                                    .foregroundStyle(.secondary)
                                Button("Forget") { library.forgetSyncPeer(peer) }
                                    .controlSize(.small)
                                    .help("Remove this device's sync file. What it shared stays.")
                            }
                        }
                    }
                    if let last = library.lastSyncAt {
                        Text("Last checked \(last.formatted(date: .omitted, time: .shortened))")
                            .font(.caption).foregroundStyle(.secondary)
                    }
                    if let problem = library.syncProblem {
                        Label(problem, systemImage: "exclamationmark.triangle").foregroundStyle(.orange).font(.caption)
                    }
                }
            }

            Section {
                Button("Open the Sync Guide") { guideTopic = "sync"; tab = .guide }
            }
        }
        .formStyle(.grouped)
    }
}
