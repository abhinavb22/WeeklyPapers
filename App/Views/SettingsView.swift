import SwiftUI

struct SettingsView: View {
    @Environment(Library.self) private var library
    @AppStorage(SettingsTab.key) private var tab = SettingsTab.data

    var body: some View {
        TabView(selection: $tab) {
            Tab("Data", systemImage: "key", value: SettingsTab.data) { DataSettings() }
            Tab("Downloads", systemImage: "arrow.down.circle", value: SettingsTab.downloads) { DownloadSettings() }
            Tab("Filters", systemImage: "line.3.horizontal.decrease.circle", value: SettingsTab.filters) { FilterSettings() }
            Tab("PubMed", systemImage: "books.vertical", value: SettingsTab.pubmed) { PubMedSettings() }
            Tab("People", systemImage: "person.2", value: SettingsTab.people) { PeopleSettings() }
            Tab("Widget", systemImage: "rectangle.on.rectangle", value: SettingsTab.widget) { WidgetSettings() }
            Tab("Appearance", systemImage: "textformat", value: SettingsTab.appearance) { AppearanceSettings() }
            Tab("Sync", systemImage: "arrow.triangle.2.circlepath", value: SettingsTab.sync) { SyncSettings() }
            Tab("Guide", systemImage: "book", value: SettingsTab.guide) { GuideSettings() }
        }
        #if os(macOS)
        .frame(width: 600, height: 560)
        #endif
        .onChange(of: library.settings.excludedFields) { _, _ in library.publishWidget(); library.startAutoDownloads() }
        .onChange(of: library.settings.topics) { _, _ in library.publishWidget() }
    }
}

// MARK: - Data sources

private struct DataSettings: View {
    @Environment(Library.self) private var library
    @State private var keyDraft = ""
    @State private var testResult: (ok: Bool, message: String)?
    @State private var testing = false

    var body: some View {
        Form {
            Section {
                ForEach(JournalID.issueJournals) { journal in
                    Toggle(journal.name, isOn: Binding(
                        get: { library.settings.enabledJournals.contains(journal) },
                        set: { on in
                            if on { library.settings.enabledJournals.insert(journal) }
                            else if library.settings.enabledJournals.count > 1 { library.settings.enabledJournals.remove(journal) }
                        }))
                }
            } header: {
                Text("Journals")
            } footer: {
                Text("Nature and Science publish weekly, Cell every two weeks. At least one journal stays on.")
                    .font(.caption).foregroundStyle(.secondary)
            }

            Section {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Springer Nature API key")
                    HStack {
                        TextField("API key", text: $keyDraft, prompt: Text("Paste your key"))
                            .textFieldStyle(.roundedBorder)
                            .labelsHidden()
                            .onSubmit(save)
                        Button("Save") { save() }
                            .disabled(keyDraft == library.settings.springerKey)
                        Button("Test") { Task { await test() } }
                            .disabled(keyDraft.trimmingCharacters(in: .whitespaces).isEmpty || testing)
                    }
                    if testing {
                        ProgressView().controlSize(.small)
                    } else if let testResult {
                        Label(testResult.message, systemImage: testResult.ok ? "checkmark.circle.fill" : "xmark.octagon.fill")
                            .foregroundStyle(testResult.ok ? .green : .red)
                            .font(.callout)
                    }
                }
                Link("Get a free key at dev.springernature.com", destination: URL(string: "https://dev.springernature.com")!)
            } header: {
                Text("Nature abstracts")
            } footer: {
                Text("Nature's abstracts, article types and subject tags come from Springer Nature's official API. The free plan is for non-commercial use and allows 500 requests a day; Weekly Papers uses about 3 per issue. The key is stored in your Keychain.")
                    .font(.caption).foregroundStyle(.secondary)
            }

            Section("Where the rest comes from") {
                Text("Each issue's contents, authors, dates, open-access status and Science's abstracts come from Crossref's open metadata. Science and Cell label their articles in their own table-of-contents RSS feeds, and Cell's feed has a short summary of each paper. OpenAlex adds subject areas for the field filters and abstracts of open-access papers. None of these need a key. PDFs are only fetched from the publisher when you open or download them.")
                    .font(.callout).foregroundStyle(.secondary)
            }
        }
        .formStyle(.grouped)
        .onAppear { keyDraft = library.settings.springerKey }
        .onChange(of: library.settings.enabledJournals) { _, _ in
            library.publishWidget()
            Task { await library.refresh() }
        }
    }

    private func save() {
        library.settings.springerKey = keyDraft.trimmingCharacters(in: .whitespacesAndNewlines)
        Task { await library.loadAbstracts(); await library.generateAISummariesIfNeeded() }
    }

    private func test() async {
        testing = true
        defer { testing = false }
        let doi = library.papers.first { $0.journal == .nature }?.doi ?? "10.1038/s41586-020-2649-2"
        do {
            let ok = try await SpringerClient(apiKey: keyDraft.trimmingCharacters(in: .whitespacesAndNewlines)).test(doi: doi)
            testResult = ok ? (true, "Key works.") : (false, "The key was accepted, but no record came back for a test paper.")
        } catch {
            testResult = (false, error.localizedDescription)
        }
    }
}

// MARK: - Downloads

private struct DownloadSettings: View {
    @Environment(Library.self) private var library
    @Environment(\.openWindow) private var openWindow
    @Environment(\.openPaper) private var openPaper
    @State private var proxyDraft = ""

    var body: some View {
        @Bindable var settings = library.settings
        Form {
            Section("Browser button") {
                HStack {
                    Text("Add the paper you're reading in Safari (or Chrome, Firefox) to Collections with one click, from a button in the favourites bar.")
                        .fixedSize(horizontal: false, vertical: true)
                    Spacer()
                    Button("Set Up…") { Bookmarklet.openInstallPage(in: library.downloadFolder) }
                        .help("Opens a page in your browser with the button to drag to the favourites bar")
                }
                Button("Copy Bookmark Address") {
                    Platform.copy(Bookmarklet.href)
                }
                .help("For pasting as a bookmark's address by hand (Edit Address)")
            }

            Section("Automatic downloads") {
                Picker("Fetch into tmp", selection: $settings.downloadLevel) {
                    ForEach(DownloadLevel.allCases) { Text($0.title).tag($0) }
                }
                .radioPicker()

                PaperSelectionEditor(title: "Which papers", selection: $settings.downloadSelection, topics: settings.topics)
                Text("Automatic downloads go to tmp and cover Nature's open-access papers only: Science and Cell check that a real browser is asking, so their PDFs come through your browser. Nothing goes to saved until you press “Save file”.")
                    .font(.caption).foregroundStyle(.secondary)
            }

            Section {
                LabeledContent("Save to") {
                    Text(library.hasFolder ? library.downloadFolder.path(percentEncoded: false) : "Not chosen yet")
                        .lineLimit(1).truncationMode(.middle)
                        .textSelection(.enabled)
                }
                HStack {
                    Button("Choose…") { chooseFolder() }
                    Spacer()
                    Group {
                        Button("Show Papers") { show(library.papersFolder) }
                        Button("Show Collections") { show(library.collectionsFolder) }
                        Button("Show tmp") { show(library.tmpFolder) }
                    }
                    .disabled(!library.hasFolder)
                }
            } header: {
                Text("Folder")
            } footer: {
                Text("Papers — papers you save with “Save file”, named like Wang_2026_Cell_Mitochondrial-ATP-promotes-T-cell.pdf. Kept until you remove them.\nCollections — one folder per label, holding aliases to the PDFs in Papers.\ntmp — PDFs fetched for reading (open-access downloads, papers you open, Science and Cell PDFs from your browser) and Cell full issues. Deleted after 30 days.")
                    .font(.caption).foregroundStyle(.secondary)
            }

            Section {
                if library.fullIssueBundles.isEmpty {
                    Text("No full issues saved.").foregroundStyle(.secondary)
                }
                ForEach(library.fullIssueBundles) { bundle in
                    LabeledContent(bundle.name) {
                        Text("\(bundle.pdfCount) PDFs · \(ByteCountFormatter.string(fromByteCount: bundle.bytes, countStyle: .file)) · deleted \(bundle.deletesOn.formatted(date: .abbreviated, time: .omitted))")
                            .foregroundStyle(.secondary)
                    }
                }
                HStack {
                    Button("Get this Cell issue…") { library.getFullIssue() }
                    Button("Show folder") { Platform.open(library.fullIssuesFolder) }
                    Spacer()
                    Button("Delete now", role: .destructive) { library.deleteAllFullIssues() }
                        .disabled(library.fullIssueBundles.isEmpty)
                }
            } header: {
                Text("Cell full issues")
            } footer: {
                Text("Click “Get this Cell issue…”, then use Cell's “Download full issue” in your browser. For the next 5 minutes Weekly Papers watches Downloads for that download (a “Cell Press_…” folder or ZIP), moves it into tmp/Full issues and stops watching. It never touches Downloads otherwise. Full issues are deleted 30 days later; papers you “Save file” are copied to saved and kept.")
                    .font(.caption).foregroundStyle(.secondary)
            }

            Section("Library access") {
                Picker("University", selection: Binding(
                    get: { KnownProxy.matching(proxyDraft)?.name ?? (proxyDraft.isEmpty ? "" : "other") },
                    set: { name in
                        if let known = KnownProxy.all.first(where: { $0.name == name }) { proxyDraft = known.prefix }
                        else if name.isEmpty || KnownProxy.matching(proxyDraft) != nil { proxyDraft = "" }   // None, or Other after a listed one
                    })) {
                    Text("None").tag("")
                    Divider()
                    Section("United States") { ForEach(KnownProxy.us) { Text($0.name).tag($0.name) } }
                    Section("Canada") { ForEach(KnownProxy.canadian) { Text($0.name).tag($0.name) } }
                    Divider()
                    Text("Other (enter the prefix below)").tag("other")
                }
                VStack(alignment: .leading, spacing: 6) {
                    Text("Proxy prefix")
                    TextField("Proxy prefix", text: $proxyDraft,
                              prompt: Text("https://login.ezproxy.yourschool.edu/login?url="))
                        .textFieldStyle(.roundedBorder)
                        .labelsHidden()
                        .onSubmit { settings.proxyPrefix = proxyDraft }
                        .onChange(of: proxyDraft) { _, new in settings.proxyPrefix = new }
                }
                .onAppear { proxyDraft = settings.proxyPrefix }
                Text("Optional. Choose your university to fill in its library proxy, or paste your school's prefix if it isn't listed. Open-access papers never use the proxy. If your school is listed in Nature's “Access through your institution”, you can leave this empty and use the sign-in below.")
                    .font(.caption).foregroundStyle(.secondary)
                HStack {
                    Button("Sign in to your library…") { openWindow(id: "signin") }
                    Spacer()
                    if library.sessionSavedAt != nil {
                        Button("Forget school session", role: .destructive) {
                            Task { await library.forgetSession() }
                        }
                    }
                }
                Group {
                    if let saved = library.sessionSavedAt {
                        Label("Sign-in remembered (updated \(saved.formatted(.relative(presentation: .named)))). It lasts until your school ends the session, or 30 days at most.",
                              systemImage: "checkmark.shield")
                    } else {
                        Label("No saved sign-in. After you sign in once, Weekly Papers remembers the session between launches.",
                              systemImage: "person.badge.key")
                    }
                }
                .font(.caption)
                .foregroundStyle(.secondary)
                Text("Only the session cookies are kept, in your Keychain — never your password. Tick “Remember me” or “Trust this browser” on your school's login page to make sessions last longer.")
                    .font(.caption).foregroundStyle(.secondary)
            }
        }
        .formStyle(.grouped)
        .onChange(of: settings.downloadLevel) { _, _ in library.startAutoDownloads() }
        .onChange(of: settings.downloadSelection) { _, _ in library.startAutoDownloads() }
        .onChange(of: settings.topics) { _, _ in library.startAutoDownloads() }
    }

    private func show(_ folder: URL) {
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        Platform.open(folder)
    }

    private func chooseFolder() { library.chooseFolder() }
}

// MARK: - Filters

private struct FilterSettings: View {
    @Environment(Library.self) private var library

    /// A binding to one field of a topic, found by id each time (safe after the topic is removed).
    private func topicBinding<T>(_ id: UUID, _ key: WritableKeyPath<TopicGroup, T>, default value: T) -> Binding<T> {
        Binding(
            get: { library.settings.topics.first { $0.id == id }?[keyPath: key] ?? value },
            set: { new in
                guard let i = library.settings.topics.firstIndex(where: { $0.id == id }) else { return }
                library.settings.topics[i][keyPath: key] = new
            })
    }

    var body: some View {
        @Bindable var settings = library.settings
        Form {
            Section {
                ForEach(Field.allCases) { field in
                    Toggle(field.title, isOn: Binding(
                        get: { !settings.excludedFields.contains(field) },
                        set: { on in
                            if on { settings.excludedFields.remove(field) } else { settings.excludedFields.insert(field) }
                        }))
                }
            } header: {
                Text("Fields")
            } footer: {
                Text("Untick fields you don't want. A paper is skipped only when every field Nature files it under is unticked, so a biophysics paper stays if Biological sciences is still ticked. Skipped papers aren't downloaded or shown in the widget.")
                    .font(.caption).foregroundStyle(.secondary)
            }

            Section("Skipped papers in “This week”") {
                Picker("Skipped papers", selection: $settings.filteredDisplay) {
                    ForEach(FilteredDisplay.allCases) { Text($0.title).tag($0) }
                }
                .pickerStyle(.segmented)
                .labelsHidden()
            }

            Section {
                // Rows bind by topic id, not by position: a binding into the array by index crashes
                // when a topic is removed while its text field is still on screen.
                ForEach(settings.topics) { topic in
                    HStack {
                        TextField("Name", text: topicBinding(topic.id, \.name, default: "")).frame(width: 130)
                        TextField("Keywords", text: topicBinding(topic.id, \.keywords, default: ""), prompt: Text("e.g. mitochondri*, mtDNA"))
                        Toggle("PubMed", isOn: topicBinding(topic.id, \.usesPubMedSetting, default: true))
                            .checkboxToggle()
                            .labelsHidden()
                            .help("Also find this topic's papers on PubMed (chosen journals, last 7 days)")
                        Toggle("bioRxiv", isOn: topicBinding(topic.id, \.usesBioRxivSetting, default: true))
                            .checkboxToggle()
                            .labelsHidden()
                            .help("Also find this topic's preprints on bioRxiv (last 7 days)")
                        Button(role: .destructive) {
                            let id = topic.id
                            // Next turn of the run loop, so the row's fields let go of it first.
                            DispatchQueue.main.async { library.settings.topics.removeAll { $0.id == id } }
                        } label: { Image(systemName: "minus.circle") }
                        .buttonStyle(.borderless)
                    }
                    .labelsHidden()
                }
                Button("Add topic") { settings.topics.append(TopicGroup(name: "New topic", keywords: "")) }
            } header: {
                Text("Topics")
            } footer: {
                Text("Keywords are comma-separated and matched against each paper's title, summary, abstract and Nature's subject tags. End a word with * to match any ending: mitochondri* matches mitochondria and mitochondrial.")
                    .font(.caption).foregroundStyle(.secondary)
            }
        }
        .formStyle(.grouped)
    }
}

// MARK: - Appearance

private struct AppearanceSettings: View {
    @AppStorage(TitleFont.key) private var choice = TitleFont.charter.rawValue
    #if os(iOS)
    @AppStorage(PDFInk.fingerKey) private var fingerDrawing = false
    #endif

    var body: some View {
        Form {
            Section {
                Picker("Title font", selection: $choice) {
                    ForEach(TitleFont.allCases) { f in
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Mitochondrial ATP promotes T cell differentiation").font(f.font(16))
                            Text("\(f.name) — \(f.note)").font(.caption).foregroundStyle(.secondary)
                        }
                        .tag(f.rawValue)
                    }
                }
                .radioPicker()
            } header: {
                Text("Paper titles")
            } footer: {
                Text("All of these come with \(Platform.isMac ? "macOS" : "iPadOS"). The lists update straight away.")
                    .font(.caption).foregroundStyle(.secondary)
            }
            #if os(iOS)
            Section {
                Toggle("Draw with a finger too", isOn: $fingerDrawing)
            } header: {
                Text("Apple Pencil")
            } footer: {
                Text("Off: only the Pencil writes on PDFs and in handwriting, so fingers scroll and zoom. On: fingers draw as well.")
                    .font(.caption).foregroundStyle(.secondary)
            }
            #endif
        }
        .formStyle(.grouped)
    }
}

// MARK: - Widget

private struct WidgetSettings: View {
    @Environment(Library.self) private var library

    var body: some View {
        @Bindable var settings = library.settings
        Form {
            Section("Widget") {
                PaperSelectionEditor(title: "Show papers from", selection: $settings.widgetSelection, topics: settings.topics)
                Picker("Change paper every", selection: $settings.rotationMinutes) {
                    Text("15 minutes").tag(15)
                    Text("30 minutes").tag(30)
                    Text("Hour").tag(60)
                    Text("2 hours").tag(120)
                }
                Text("The widget shows news only (no research articles or reviews). macOS limits how often widgets update, so 15 minutes is the shortest. Use the ‹ › arrows on the widget to step through the news yourself.")
                    .font(.caption).foregroundStyle(.secondary)
            }

            Section("Summaries") {
                Picker("Summary", selection: $settings.summarySource) {
                    ForEach(SummarySource.allCases) { Text($0.title).tag($0) }
                }
                .radioPicker()

                if settings.summarySource == .ai {
                    if let reason = Summarizer.unavailableReason {
                        Label(reason, systemImage: "exclamationmark.triangle").foregroundStyle(.orange)
                    } else if library.isSummarizing {
                        HStack { ProgressView().controlSize(.small); Text("Writing summaries…").foregroundStyle(.secondary) }
                    } else {
                        Button("Rewrite AI summaries") {
                            library.clearAISummaries()
                            Task { await library.generateAISummariesIfNeeded() }
                        }
                    }
                }
                Text("AI summaries are written on this Mac by Apple Intelligence from each paper's abstract. They can occasionally get details wrong and are marked with ✦. Nature's summary is used until one is ready.")
                    .font(.caption).foregroundStyle(.secondary)
            }

            Section("Adding the widget") {
                Text("Right-click the desktop, choose Edit Widgets, and search for “Weekly Papers”.")
                    .font(.callout)
            }
        }
        .formStyle(.grouped)
        .onChange(of: settings.widgetSelection) { _, _ in
            library.publishWidget()
            Task { await library.generateAISummariesIfNeeded() }
        }
        .onChange(of: settings.rotationMinutes) { _, _ in library.publishWidget() }
    }
}

// MARK: - Choosing papers (shared by downloads and widget)

/// "Everything this week", or any combination of topics.
private struct PaperSelectionEditor: View {
    let title: String
    @Binding var selection: PaperSelection
    let topics: [TopicGroup]

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title)
            Toggle("Everything this week (after field filters)", isOn: $selection.allThisWeek)
            if !selection.allThisWeek {
                if topics.isEmpty {
                    Text("Add topics in the Filters tab first.")
                        .font(.caption).foregroundStyle(.secondary)
                        .padding(.leading, 20)
                }
                Toggle("People you follow", isOn: Binding(
                    get: { selection.people ?? false },
                    set: { selection.people = $0 }))
                    .padding(.leading, 20)
                ForEach(topics) { topic in
                    Toggle(topic.name, isOn: Binding(
                        get: { selection.topicIDs.contains(topic.id) },
                        set: { on in
                            if on { selection.topicIDs.insert(topic.id) } else { selection.topicIDs.remove(topic.id) }
                        }))
                        .padding(.leading, 20)
                }
                if selection.people != true && !topics.contains(where: { selection.topicIDs.contains($0.id) }) {
                    Text("Tick People or at least one topic, otherwise no papers are chosen.")
                        .font(.caption).foregroundStyle(.orange)
                        .padding(.leading, 20)
                }
            }
        }
        .checkboxToggle()
    }
}


// MARK: - PubMed

private struct PubMedSettings: View {
    @Environment(Library.self) private var library
    @State private var newJournal = ""

    var body: some View {
        @Bindable var settings = library.settings
        Form {
            Section {
                Toggle("Add PubMed papers to topic views", isOn: $settings.pubmedEnabled)
                Text("Each topic also lists papers added to PubMed in the last 7 days that match its keywords (in the title or abstract) and come from the journals below. They appear only under topics, never in “This week”. Each topic can opt out with its PubMed checkbox in Filters. Source: PubMed search, with details from Europe PMC — no key needed.")
                    .font(.caption).foregroundStyle(.secondary)
            }

            Section {
                Toggle("Add bioRxiv preprints for your topics", isOn: $settings.biorxivEnabled)
                Text("Weekly ▸ bioRxiv lists preprints posted in the last 7 days whose title or abstract matches a topic's keywords. Each topic can opt out with its bioRxiv checkbox in Filters. Source: Europe PMC's preprint index — no key needed. Preprints open in your regular browser, because bioRxiv checks for people before giving out PDFs.")
                    .font(.caption).foregroundStyle(.secondary)
            }

            if settings.pubmedEnabled {
                Section {
                    ForEach(PubMedCatalog.groups, id: \.name) { group in
                        DisclosureGroup {
                            ForEach(group.journals, id: \.self) { journal in
                                Toggle(journal, isOn: Binding(
                                    get: { !settings.pubmedJournalsOff.contains(journal) },
                                    set: { on in
                                        if on { settings.pubmedJournalsOff.remove(journal) } else { settings.pubmedJournalsOff.insert(journal) }
                                    }))
                                    .checkboxToggle()
                            }
                        } label: {
                            let on = group.journals.filter { !settings.pubmedJournalsOff.contains($0) }.count
                            LabeledContent(group.name, value: "\(on) of \(group.journals.count)")
                        }
                    }
                    ForEach(settings.customPubmedJournals, id: \.self) { journal in
                        HStack {
                            Text(journal)
                            Spacer()
                            Button(role: .destructive) {
                                settings.customPubmedJournals.removeAll { $0 == journal }
                            } label: { Image(systemName: "minus.circle") }
                            .buttonStyle(.borderless)
                        }
                    }
                    HStack {
                        TextField("Add a journal", text: $newJournal, prompt: Text("PubMed abbreviation, e.g. Mol Metab"))
                            .textFieldStyle(.roundedBorder)
                            .labelsHidden()
                            .onSubmit(addJournal)
                        Button("Add", action: addJournal)
                            .disabled(newJournal.trimmingCharacters(in: .whitespaces).isEmpty)
                    }
                } header: {
                    Text("Journals (\(settings.activePubmedJournals.count) on)")
                } footer: {
                    Text("Use the journal's PubMed (NLM) abbreviation, as shown on its PubMed pages — e.g. “Mol Metab”, “Cell Death Differ”.")
                        .font(.caption).foregroundStyle(.secondary)
                }
            }
        }
        .formStyle(.grouped)
        .onChange(of: settings.pubmedEnabled) { _, _ in Task { await library.loadPubMed(); library.publishWidget() } }
        .onChange(of: settings.biorxivEnabled) { _, _ in Task { await library.loadBioRxiv(); library.publishWidget() } }
    }

    private func addJournal() {
        let j = newJournal.trimmingCharacters(in: .whitespaces)
        guard !j.isEmpty, !library.settings.activePubmedJournals.contains(j) else { return }
        library.settings.customPubmedJournals.append(j)
        newJournal = ""
    }
}


// MARK: - People

private struct PeopleSettings: View {
    @Environment(Library.self) private var library
    @State private var lastName = ""
    @State private var firstName = ""
    @State private var initials = ""
    @State private var affiliation = ""
    @State private var searching = false
    @State private var searched = false
    @State private var total = 0
    @State private var candidates: [ORCIDCandidate] = []
    @State private var selectedORCID: String?
    @State private var lookupError: String?
    @State private var manualORCID = ""

    private var manualORCIDValid: String? { Person.validOrcid(manualORCID) }
    private var manualORCIDInvalid: Bool { !manualORCID.trimmingCharacters(in: .whitespaces).isEmpty && manualORCIDValid == nil }

    var body: some View {
        @Bindable var settings = library.settings
        Form {
            Section {
                if settings.people.isEmpty {
                    Text("No one yet. Add a researcher below.").foregroundStyle(.secondary)
                }
                ForEach(settings.people) { person in
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(person.displayName)
                            Text(detail(for: person)).font(.caption).foregroundStyle(.secondary)
                        }
                        Spacer()
                        Button(role: .destructive) {
                            let id = person.id   // plain value, safe to remove by
                            library.settings.people.removeAll { $0.id == id }
                            library.publishWidget()
                        } label: { Image(systemName: "minus.circle") }
                        .buttonStyle(.borderless)
                    }
                }
                Toggle("Only search the chosen PubMed journals", isOn: $settings.peopleChosenJournalsOnly)
                Picker("Show their papers from", selection: $settings.peopleRange) {
                    ForEach(PeopleRange.allCases) { Text($0.title).tag($0) }
                }
            } header: {
                Text("Following")
            } footer: {
                Text("All their papers appear together under People in the sidebar: their papers over the range chosen above (any journal unless limited) plus this week's Nature, Science and Cell papers. Weekly and its PubMed row only show their last 30 days. People without an ORCID iD are found in PubMed by surname and first name (or initials).")
                    .font(.caption).foregroundStyle(.secondary)
            }

            Section {
                Picker("Find their papers with", selection: $settings.peopleOpenAlex) {
                    Text("Europe PMC").tag(false)
                    Text("Europe PMC + OpenAlex").tag(true)
                }
                .radioPicker()
            } header: {
                Text("People with an ORCID iD")
            } footer: {
                Text(settings.peopleOpenAlex
                     ? "Europe PMC finds papers with their ORCID iD on the paper or claimed on their ORCID record. OpenAlex adds papers it has grouped under their author profile even without the iD (often as a middle author); it's usually right but can occasionally include a namesake. Updating People with OpenAlex can take a while, especially for people with many papers."
                     : "Europe PMC finds papers with their ORCID iD on the paper or claimed on their ORCID record. Papers where the iD is missing (common for middle authors) aren't found; add OpenAlex to include them, though updating takes longer.")
                    .font(.caption).foregroundStyle(.secondary)
            }

            Section {
                field("Surname", $lastName, "e.g. Chandel")
                field("First name", $firstName, "e.g. Navdeep (more precise than initials)")
                field("Initials", $initials, "if you don't know the first name, e.g. NS")
                field("Affiliation word", $affiliation, "optional, e.g. Northwestern, Tsinghua")
                TextField("ORCID", text: $manualORCID, prompt: Text("optional, if you know it, e.g. 0000-0002-1825-0097"))
                    .textFieldStyle(.roundedBorder)
                if manualORCIDInvalid {
                    Text("That doesn't look like a valid ORCID iD (16 characters, last one a digit or X). Check for a typo.")
                        .font(.caption).foregroundStyle(.red)
                } else if manualORCIDValid != nil {
                    Text("Using this ORCID iD — no need for Find ORCID.").font(.caption).foregroundStyle(.secondary)
                }
                HStack {
                    Button("Find ORCID") { Task { await findORCID() } }
                        .disabled(lastName.trimmingCharacters(in: .whitespaces).isEmpty || searching)
                    if searching { ProgressView().controlSize(.small) }
                    Spacer()
                    Button("Add person") { add() }
                        .keyboardShortcut(.defaultAction)
                        .disabled(lastName.trimmingCharacters(in: .whitespaces).isEmpty
                                  || (firstName.trimmingCharacters(in: .whitespaces).isEmpty && initials.trimmingCharacters(in: .whitespaces).isEmpty)
                                  || manualORCIDInvalid)
                }
                if let lookupError {
                    Label(lookupError, systemImage: "exclamationmark.triangle").foregroundStyle(.orange).font(.callout)
                } else if searched && manualORCIDValid == nil {
                    if candidates.isEmpty {
                        Text("No ORCID record found. The person will be followed by name.")
                            .font(.callout).foregroundStyle(.secondary)
                    } else {
                        let trimmedAffiliation = affiliation.trimmingCharacters(in: .whitespaces)
                        if selectedORCID != nil && candidates.count == 1 {
                            Text("One ORCID record found and selected.").font(.caption).foregroundStyle(.secondary)
                        } else if selectedORCID != nil {
                            Text("Selected the only person employed at a place matching “\(trimmedAffiliation)”. Check it's the right person.").font(.caption).foregroundStyle(.secondary)
                        } else if !trimmedAffiliation.isEmpty && !candidates.contains(where: \.matchesAffiliation) {
                            Text("No one with this name lists an employer matching “\(trimmedAffiliation)” on ORCID (education doesn't count, and profiles are often incomplete), so here are all records for the name.")
                                .font(.caption).foregroundStyle(.orange)
                        } else if total > candidates.count {
                            Text("\(total) ORCID records share this name. People employed at a place matching your affiliation word are shown first (✓).")
                                .font(.caption).foregroundStyle(.orange)
                        }
                        Picker("ORCID iD", selection: $selectedORCID) {
                            Text("No ORCID — match by name only").tag(String?.none)
                            ForEach(candidates) { c in
                                Text("\(c.matchesAffiliation ? "✓ " : "")\(c.name) · \(c.institutions.prefix(2).joined(separator: ", ").isEmpty ? "no employer listed" : c.institutions.prefix(2).joined(separator: ", ")) · \(c.orcid)")
                                    .tag(Optional(c.orcid))
                            }
                        }
                        .radioPicker()
                    }
                }
            } header: {
                Text("Add a person")
            } footer: {
                Text("Find ORCID looks the name up in the public ORCID registry and shows each person's employers (not education). With one match it's picked for you; otherwise choose the right person by employer, or follow by name only.")
                    .font(.caption).foregroundStyle(.secondary)
            }
        }
        .formStyle(.grouped)
        .onChange(of: settings.peopleChosenJournalsOnly) { _, _ in Task { await library.loadPeople() } }
        .onChange(of: settings.peopleRange) { _, _ in Task { await library.loadPeople() } }
        .onChange(of: settings.peopleOpenAlex) { _, _ in Task { await library.loadPeople() } }
    }

    private func field(_ label: String, _ text: Binding<String>, _ prompt: String) -> some View {
        TextField(label, text: text, prompt: Text(prompt))
            .textFieldStyle(.roundedBorder)
            .onChange(of: text.wrappedValue) { _, _ in searched = false; candidates = []; selectedORCID = nil }
    }

    private func detail(for p: Person) -> String {
        var parts: [String] = []
        if let orcid = p.orcid { parts.append("ORCID \(orcid)" + (p.orcidInstitution.map { " · \($0)" } ?? "")) } else { parts.append("matched by name") }
        if !p.affiliation.isEmpty { parts.append("affiliation: \(p.affiliation)") }
        return parts.joined(separator: " · ")
    }

    private func findORCID() async {
        searching = true
        lookupError = nil
        defer { searching = false }
        do {
            let r = try await ORCIDClient.search(lastName: lastName.trimmingCharacters(in: .whitespaces),
                                                 firstName: firstName.trimmingCharacters(in: .whitespaces),
                                                 initials: initials.trimmingCharacters(in: .whitespaces),
                                                 affiliation: affiliation.trimmingCharacters(in: .whitespaces))
            total = r.total
            candidates = r.candidates
            selectedORCID = r.autoPick
            searched = true
        } catch {
            lookupError = "Couldn't reach the ORCID registry: \(error.localizedDescription)"
        }
    }

    private func add() {
        let trimmed = { (s: String) in s.trimmingCharacters(in: .whitespaces) }
        // An ORCID typed in by hand wins over one picked from the search.
        let manual = manualORCIDValid
        let orcid = manual ?? selectedORCID
        let person = Person(lastName: trimmed(lastName), firstName: trimmed(firstName), initials: trimmed(initials),
                            affiliation: trimmed(affiliation), orcid: orcid,
                            orcidInstitution: manual == nil ? candidates.first { $0.orcid == selectedORCID }?.institutions.first : nil)
        library.settings.people.append(person)
        lastName = ""; firstName = ""; initials = ""; affiliation = ""; manualORCID = ""
        searched = false; candidates = []; selectedORCID = nil
        Task {
            // For a hand-entered iD, fetch the current employer to show next to the name.
            if let manual, let employer = (try? await ORCIDClient.employments(of: manual))?.first,
               let i = library.settings.people.firstIndex(where: { $0.id == person.id }) {
                library.settings.people[i].orcidInstitution = employer
            }
            await library.loadPeople()
            library.publishWidget()
        }
    }
}
