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
                Text("Put your Weekly Papers folder in iCloud Drive, Dropbox or another sync service, choose it on each Mac or iPad, and turn this on on each one. Collections, labels, your reading list, Come back later / Dismissed and settings then stay the same everywhere. PDFs with highlights, notes, citations and supplementary files travel as files in the folder.")
                    .font(.caption).foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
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
                            Text("This folder doesn't look like it's in iCloud Drive or a cloud-storage folder. Your other devices only see changes if something copies the folder between them. To move it, drag the folder into iCloud Drive in Finder on your Mac, then choose it again in Settings → Downloads.")
                                .fixedSize(horizontal: false, vertical: true)
                        } icon: { Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(.orange) }
                        .font(.caption)
                    }
                } else {
                    Text("Choose a folder in Settings → Downloads first.").font(.caption).foregroundStyle(.secondary)
                }
            }

            if library.syncEnabled {
                Section("Devices") {
                    LabeledContent("This \(Platform.deviceKind)", value: Library.syncDeviceName)
                    if library.syncPeers.isEmpty {
                        Text("No other device yet. Turn on sync on your other Mac or iPad with the same folder.")
                            .font(.caption).foregroundStyle(.secondary)
                    }
                    ForEach(library.syncPeers) { peer in
                        LabeledContent(peer.name) {
                            HStack(spacing: 8) {
                                Text(peer.updated.timeIntervalSince1970 > 1 ? "changed \(peer.updated.formatted(.relative(presentation: .named)))" : "joined")
                                    .foregroundStyle(.secondary)
                                Button("Forget") { library.forgetSyncPeer(peer) }
                                    .controlSize(.small)
                                    .help("For a device you no longer use: its sync file goes to the Trash. Anything it shared stays.")
                            }
                        }
                    }
                    if let last = library.lastSyncAt {
                        Text("Last checked \(last.formatted(date: .omitted, time: .shortened)). Changes from your other devices arrive once the sync service has copied them, usually within a minute.")
                            .font(.caption).foregroundStyle(.secondary)
                    }
                    if let problem = library.syncProblem {
                        Label(problem, systemImage: "exclamationmark.triangle").foregroundStyle(.orange).font(.caption)
                    }
                }
            }

            Section("Good to know") {
                VStack(alignment: .leading, spacing: 6) {
                    Text("• Your Springer key and library sign-in stay on each device: add them once on each.")
                    Text("• Don't edit the same note or highlight the same PDF on two devices at the same moment; the sync service may keep two copies.")
                    Text("• In iCloud Drive, right-click the folder → Keep Downloaded on a Mac (on iPad: long-press it in Files → Keep Downloaded) so PDFs are there when you're offline.")
                }
                .font(.caption).foregroundStyle(.secondary)
                Button("Open the Sync Guide") { guideTopic = "sync"; tab = .guide }
            }
        }
        .formStyle(.grouped)
    }
}
