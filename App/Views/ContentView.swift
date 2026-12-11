import SwiftUI

enum SidebarItem: Hashable {
    case weekly                 // every journal's latest issue plus recent PubMed papers
    case journal(JournalID)     // one of them (PubMed included)
    case collections            // your personal collection
    case people                 // papers by the people you follow (range set in Settings)
    case imports                // search PubMed and add papers to Collections
    case readingList            // My reading list (ordered, with read ticks)
    case notes                  // every note in Notes/, with an editor

    var isWeekly: Bool {
        switch self {
        case .weekly, .journal: true
        default: false
        }
    }
}

/// Filters chosen in the list, kept while you move between sidebar rows.
@Observable final class ListFilters {
    /// Weekly: topic ids (and "people") — a paper shows if it matches any. Empty = everything.
    var topics: Set<String> = []
    /// Collections: labels — a paper shows if it has any. Empty = everything.
    var labels: Set<String> = []
    /// Collections: only papers with a PDF in Papers/.
    var savedOnly = false
    /// Collections: with several labels chosen, a paper needs all of them (otherwise any one).
    var labelsMatchAll = false
    /// Collections: only papers without any label (to label them). Replaces label filters.
    var noLabel = false
    /// People: followed people (Person ids) — a paper shows if it's by any of them. Empty = everyone.
    var people: Set<UUID> = []
}

struct ContentView: View {
    @Environment(Library.self) private var library
    @Environment(\.openWindow) private var openWindow
    @Environment(\.openPaper) private var openPaper
    @State private var selection: SidebarItem? = .weekly
    @State private var filters = ListFilters()
    @State private var search = ""
    /// The quick start, shown once on first launch (and from Help → Quick Start).
    @AppStorage("quickStartShown") private var quickStartShown = false
    @State private var showQuickStart = false
    @State private var showChooseFolder = false
    #if os(iOS)
    @State private var readers = ReaderPresenter.shared
    @State private var showSettings = false
    #endif

    var body: some View {
        NavigationSplitView {
            SidebarView(selection: $selection)
                .navigationSplitViewColumnWidth(min: 220, ideal: 250)
        } detail: {
            if selection == .imports {
                ImportsView()
            } else if selection == .readingList {
                ReadingListView()
            } else if selection == .notes {
                NotesListView(search: search)
            } else {
                PaperListView(item: selection ?? .weekly, search: search, filters: filters)
            }
        }
        .searchable(text: $search, placement: .toolbar, prompt: "Search titles and summaries")
        .toolbar {
            ToolbarItem {
                if library.isRefreshing {
                    ProgressView().controlSize(.small)
                } else {
                    Button { Task { await library.refresh() } } label: { Label("Refresh", systemImage: "arrow.clockwise") }
                        .tourAnchor("toolbar.refresh")
                        .help(library.lastRefresh.map { "Check for new issues and papers (last checked \($0.formatted(.relative(presentation: .named))))" } ?? "Check for new issues and papers")
                }
            }
        }
        // SwiftUI leaves a single-window scene out of the Window menu, and macOS's ⌘` cycling skips
        // windows that aren't in it, so switching between windows never reached this one. Put it back.
        #if os(macOS)
        .background(WindowAccessor { w in
            if w.isExcludedFromWindowsMenu { w.isExcludedFromWindowsMenu = false }
        })
        #else
        // iPad: papers open full screen over the library; Settings is a sheet.
        .fullScreenCover(item: Binding(get: { readers.target }, set: { readers.target = $0 })) { target in
            NavigationStack {
                ReaderView(paperID: target.paperID, supplementPath: target.supplementPath)
            }
            .environment(library)
            .paperOpener()
        }
        .sheet(isPresented: $showSettings) { SettingsSheet().environment(library) }
        .onReceive(NotificationCenter.default.publisher(for: .showSettings)) { _ in showSettings = true }
        #endif
        .sheet(isPresented: $showQuickStart) {
            OnboardingView { showQuickStart = false; quickStartShown = true }
                .interactiveDismissDisabled(!library.hasFolder)
        }
        .sheet(isPresented: $showChooseFolder) {
            ChooseFolderSheet { showChooseFolder = false }
        }
        .onAppear {
            if !quickStartShown { showQuickStart = true }
            else if !library.hasFolder { showChooseFolder = true }
        }
        .onReceive(NotificationCenter.default.publisher(for: .showQuickStart)) { _ in showQuickStart = true }
        .sheet(item: Binding(get: { library.browserAdd }, set: { library.browserAdd = $0 })) { item in
            BrowserAddSheet(item: item).environment(library)
        }
        .sheet(item: Binding(get: { library.droppedFiles }, set: { library.droppedFiles = $0 })) { item in
            DroppedFilesSheet(item: item).environment(library)
        }
        .onOpenURL { url in
            // The browser button: add the paper on the page to Collections.
            if let fields = DeepLink.addRequest(from: url) {
                #if os(macOS)
                NSApp.activate(ignoringOtherApps: true)
                #endif
                library.handleBrowserAdd(fields)
                return
            }
            if DeepLink.isReadingList(url) {
                selection = .readingList
                #if os(macOS)
                NSApp.activate(ignoringOtherApps: true)
                // Put the main window in front of any open paper windows.
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) {
                    NSApp.orderedWindows
                        .first { $0.isVisible && $0.identifier?.rawValue.hasPrefix("reader") != true && $0.canBecomeMain }?
                        .makeKeyAndOrderFront(nil)
                }
                #else
                ReaderPresenter.shared.target = nil
                #endif
                return
            }
            guard let id = DeepLink.paperID(from: url) else { return }
            openPaper(id)
            #if os(macOS)
            // The link also brings the main window forward; put the paper's window back in front.
            for delay in [0.15, 0.5] {
                DispatchQueue.main.asyncAfter(deadline: .now() + delay) {
                    NSApp.orderedWindows
                        .first { $0.identifier?.rawValue.hasPrefix("reader") == true && $0.isVisible }?
                        .makeKeyAndOrderFront(nil)
                }
            }
            #endif
        }
        .task {
            // The cache is shown straight away; sources are only fetched when their weekly slot has passed
            // (Nature and Cell: Wed 12:00 and 18:00, Science: Thu 12:00 and 18:00, PubMed/bioRxiv/People: Sun 09:00).
            await library.refreshDue()
            library.scheduleCitationSync()
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(15 * 60))
                await library.refreshDue()
            }
        }
        .onChange(of: library.settings.summarySource) { _, _ in
            library.publishWidget()
            Task { await library.generateAISummariesIfNeeded() }
        }
    }
}

// MARK: - Sidebar

struct SidebarView: View {
    @Environment(Library.self) private var library
    @Binding var selection: SidebarItem?

    @State private var weeklyOpen = true

    var body: some View {
        List(selection: $selection) {
            Section {
            DisclosureGroup(isExpanded: $weeklyOpen) {
                ForEach(library.enabledJournals) { journal in
                    JournalRow(journal: journal, issue: library.issues[journal])
                        .tag(SidebarItem.journal(journal))
                        .contextMenu {
                            if journal == .cell && Platform.isMac {
                                Button("Get Full Issue in Browser") { library.getFullIssue() }
                            }
                            if let page = library.issues[journal]?.tocPageURL {
                                Button("Open Issue Page") { Platform.open(page) }
                            }
                        }
                }
                if library.settings.pubmedEnabled || !library.settings.people.isEmpty {
                    Label {
                        VStack(alignment: .leading, spacing: 1) {
                            Text("PubMed")
                            Text("Your topics and people").font(.caption).foregroundStyle(.secondary)
                        }
                    } icon: {
                        Image(systemName: "books.vertical.fill").foregroundStyle(JournalID.pubmed.accent)
                    }
                    .badge(library.allPubmedPapers.count)
                    .tag(SidebarItem.journal(.pubmed))
                }
                if library.settings.biorxivEnabled && !library.settings.topics.isEmpty {
                    Label {
                        VStack(alignment: .leading, spacing: 1) {
                            Text("bioRxiv")
                            Text("Preprints for your topics").font(.caption).foregroundStyle(.secondary)
                        }
                    } icon: {
                        Image(systemName: "doc.text.fill").foregroundStyle(JournalID.biorxiv.accent)
                    }
                    .badge(library.allBioRxivPapers.count)
                    .tag(SidebarItem.journal(.biorxiv))
                }
            } label: {
                Label { Text("Weekly").font(.headline) } icon: { Image(systemName: "newspaper.fill").foregroundStyle(.blue) }
                    .tourAnchor("sidebar.weekly")
                    .badge(library.papers.count + library.allPubmedPapers.count + library.allBioRxivPapers.count)
                    .tag(SidebarItem.weekly)
            }
            }
            // Separate sections give a little space between the groups.
            Section {
                Label { Text("Collections").font(.headline) } icon: { Image(systemName: "bookmark.fill").foregroundStyle(.blue) }
                    .tourAnchor("sidebar.collections")
                    .badge(library.collected.count - library.collectionRemovals.count)
                    .tag(SidebarItem.collections)
            }
            Section {
                Label { Text("My reading list").font(.headline) } icon: {
                    Image(systemName: "checklist").foregroundStyle(.red)
                }
                .tourAnchor("sidebar.readingList")
                .badge(library.unreadReading.count)
                .tag(SidebarItem.readingList)
            }
            Section {
                let _ = NoteSummaries.shared.version   // recount when a note is saved
                Label { Text("Notes").font(.headline) } icon: {
                    Image(systemName: "note.text").foregroundStyle(.orange)
                }
                .tourAnchor("sidebar.notes")
                .badge(library.noteFiles().count)
                .tag(SidebarItem.notes)
            }
            if !library.settings.people.isEmpty {
                Section {
                    Label {
                        VStack(alignment: .leading, spacing: 1) {
                            Text("People").font(.headline)
                            Text(library.settings.peopleRange.title).font(.caption).foregroundStyle(.secondary)
                        }
                    } icon: {
                        Image(systemName: "person.2.fill").foregroundStyle(.purple)
                    }
                    .tourAnchor("sidebar.people")
                    .badge(library.allPeoplePapers.count)
                    .tag(SidebarItem.people)
                }
            }
            if Platform.isMac { Section {
                Label { Text("Imports").font(.headline) } icon: {
                    Image(systemName: "square.and.arrow.down.on.square.fill").foregroundStyle(.indigo)
                }
                .tourAnchor("sidebar.imports")
                .tag(SidebarItem.imports)
                .help("Search PubMed by title, author, journal or PMID")
            } }
            SettingsButton { Label("Settings", systemImage: "gearshape") }
                .buttonStyle(.plain)
                .foregroundStyle(.secondary)
                .padding(.top, 8)
        }
        .onReceive(NotificationCenter.default.publisher(for: Platform.didBecomeActive)) { _ in
            library.refreshLabels()   // puts back aliases removed in Finder
            library.refreshSupplements()   // files may have been added or removed in Finder
            library.loadReadingList() // the widget may have ticked papers as read
            NoteSummaries.shared.invalidate()   // notes may have been edited in Obsidian
        }
        .safeAreaInset(edge: .bottom) {
            if let note = library.autoDownloadNote {
                Text(note).font(.caption).foregroundStyle(.secondary)
                    .padding(8).frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }
}

/// A journal in the sidebar with its current issue underneath.
struct JournalRow: View {
    let journal: JournalID
    let issue: Issue?

    var body: some View {
        Label {
            VStack(alignment: .leading, spacing: 1) {
                Text(journal.name)
                Text(issue.map { "\($0.label) · \($0.shortDate)" } ?? "Not loaded yet")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        } icon: {
            Image(systemName: "book.closed.fill").foregroundStyle(journal.accent)
        }
        .badge(issue?.papers.count ?? 0)
    }
}


extension Notification.Name {
    /// Help → Quick Start.
    static let showQuickStart = Notification.Name("WeeklyPapersShowQuickStart")
}
