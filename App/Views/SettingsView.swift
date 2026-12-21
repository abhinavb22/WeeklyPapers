import SwiftUI
import UniformTypeIdentifiers

struct SettingsView: View {
    @Environment(Library.self) private var library
    @AppStorage(SettingsTab.key) private var tab = SettingsTab.data

    var body: some View {
        TabView(selection: $tab) {
            Tab("Data", systemImage: "key", value: SettingsTab.data) { DataSettings() }
            Tab("Filters", systemImage: "line.3.horizontal.decrease.circle", value: SettingsTab.filters) { FilterSettings() }
            Tab("Downloads", systemImage: "arrow.down.circle", value: SettingsTab.downloads) { DownloadSettings() }
            Tab("PubMed", systemImage: "books.vertical", value: SettingsTab.pubmed) { PubMedSettings() }
            Tab("People", systemImage: "person.2", value: SettingsTab.people) { PeopleSettings() }
            Tab("Email", systemImage: "envelope", value: SettingsTab.email) { EmailSettings() }
            Tab("Widget", systemImage: "rectangle.on.rectangle", value: SettingsTab.widget) { WidgetSettings() }
            Tab("Appearance", systemImage: "textformat", value: SettingsTab.appearance) { AppearanceSettings() }
            Tab("Sync", systemImage: "arrow.triangle.2.circlepath", value: SettingsTab.sync) { SyncSettings() }
            Tab("Guide", systemImage: "book", value: SettingsTab.guide) { GuideSettings() }
        }
        #if os(macOS)
        .frame(width: 760, height: 620)
        // No text field starts selected, when Settings opens or on switching tabs.
        .background(NoInitialFocus(trigger: tab))
        // Next time, open on Data again (links like Guide pick their own tab before opening).
        .onDisappear { tab = .data }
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
        @Bindable var settings = library.settings
        Form {
            Section {
                // One row per field, its journals as checkboxes, left-aligned under each other.
                ForEach(JournalField.allCases) { field in
                    LabeledContent(field.title) {
                        VStack(alignment: .leading, spacing: 4) {
                            ForEach(field.journals) { journal in
                                Toggle(journal.name, isOn: Binding(
                                    get: { settings.enabledJournals.contains(journal) },
                                    set: { on in
                                        if on { settings.enabledJournals.insert(journal) }
                                        else { settings.enabledJournals.remove(journal) }
                                    }))
                                    .checkboxToggle()
                            }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
            } header: {
                Text("Weekly Journals (\(settings.enabledJournals.count) on)")
            }

            Section {
                Toggle("Add PubMed papers to topic views", isOn: $settings.pubmedEnabled)
            } header: {
                Text("PubMed")
            }

            Section {
                Toggle("Add bioRxiv preprints for your topics", isOn: $settings.biorxivEnabled)
            } header: {
                Text("bioRxiv")
            }

            Section {
                Toggle("Add medRxiv preprints for your topics", isOn: $settings.medrxivEnabled)
            } header: {
                Text("medRxiv")
            }

            Section {
                Toggle("Add arXiv preprints for your topics", isOn: $settings.arxivEnabled)
            } header: {
                Text("arXiv")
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
                Text("Free key. Stored in your Keychain.")
                    .font(.caption).foregroundStyle(.secondary)
            }

            Section {
                // Journals ticked for Weekly, in field order.
                ForEach(JournalID.issueJournals.filter { settings.enabledJournals.contains($0) }) { j in
                    LabeledContent(j.name) { ScheduleEditor(source: j.rawValue) }
                }
                if settings.pubmedEnabled || settings.biorxivEnabled || settings.medrxivEnabled || settings.arxivEnabled {
                    LabeledContent("PubMed & preprints") { ScheduleEditor(source: JournalID.pubmed.rawValue) }
                }
                LabeledContent("People") { ScheduleEditor(source: UpdateSchedule.people) }
            } header: {
                Text("Update Times")
            }
        }
        .formStyle(.grouped)
        .onAppear { keyDraft = library.settings.springerKey }
        .onChange(of: library.settings.enabledJournals) { _, _ in
            library.publishWidget()
            // Only fetches journals just turned on (and anything due), not every ticked journal again.
            Task { await library.refresh(force: false) }
        }
        .onChange(of: settings.pubmedEnabled) { _, _ in Task { await library.loadPubMed(); library.publishWidget() } }
        .onChange(of: settings.biorxivEnabled) { _, _ in Task { await library.loadBioRxiv(); library.publishWidget() } }
        .onChange(of: settings.medrxivEnabled) { _, _ in Task { await library.loadMedRxiv(); library.publishWidget() } }
        .onChange(of: settings.arxivEnabled) { _, _ in Task { await library.loadArXiv(); library.publishWidget() } }
        // A time moved earlier may have just passed: check what's now due.
        .onChange(of: settings.updateSchedules) { _, _ in Task { await library.refreshDue() } }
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
                    Text("Save papers from your browser in one click.")
                        .fixedSize(horizontal: false, vertical: true)
                    Spacer()
                    Button("Set Up…") { Bookmarklet.openInstallPage(in: library.downloadFolder) }
                        .help("Opens the button to drag to your favourites bar")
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
                Text("Full issue")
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
                        Label("Signed in (\(saved.formatted(.relative(presentation: .named))))",
                              systemImage: "checkmark.shield")
                    } else {
                        Label("Not signed in",
                              systemImage: "person.badge.key")
                    }
                }
                .font(.caption)
                .foregroundStyle(.secondary)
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
    /// Topic test results (last week's counts per source), and the topics being tested.
    @State private var counts: [UUID: Library.TopicCounts] = [:]
    @State private var testing: Set<UUID> = []
    /// Keywords each topic had when Settings opened or was last tested: a test runs only after a change.
    @State private var testedKeywords: [UUID: String] = [:]
    /// The topic being dragged by its handle to a new place in the list.
    @State private var dragging: UUID?

    /// Counts last week's papers for a topic in each source (see TopicTestLine).
    private func test(_ id: UUID) async {
        guard let topic = library.settings.topic(id), !topic.terms.isEmpty else { return }
        testing.insert(id)
        testedKeywords[id] = topic.keywords
        await library.testCounts(for: topic) { counts[id] = $0 }
        testing.remove(id)
    }

    /// Column widths shared by the header and the topic rows, so they line up.
    private enum Col {
        static let name: CGFloat = 110, source: CGFloat = 26, remove: CGFloat = 22, handle: CGFloat = 16, inset: CGFloat = 10
        /// Room above the checkboxes for the slanted source titles.
        static let headerHeight: CGFloat = 112
    }

    /// A source title written straight up above its checkbox, so the three checkbox columns stay narrow.
    /// Turned about its bottom-left corner, the text ends up just left of that corner, so it's moved
    /// right by half a column plus half a line to centre it over the checkbox.
    private func slanted(_ title: String) -> some View {
        Text(title)
            .fixedSize()
            .rotationEffect(.degrees(-90), anchor: .bottomLeading)
            .offset(x: Col.source / 2 + 8, y: -2)
            .frame(width: Col.source, height: Col.headerHeight, alignment: .bottomLeading)
    }

    /// A binding to one field of a topic, found by id each time (safe after the topic is removed).
    private func topicBinding<T>(_ id: UUID, _ key: WritableKeyPath<TopicGroup, T>, default value: T) -> Binding<T> {
        Binding(
            get: { library.settings.topics.first { $0.id == id }?[keyPath: key] ?? value },
            set: { new in
                guard let i = library.settings.topics.firstIndex(where: { $0.id == id }) else { return }
                library.settings.topics[i][keyPath: key] = new
            })
    }

    /// A topic's PubMed-All or PubMed-Select checkbox. Ticking either turns PubMed on with
    /// that scope; unticking it turns PubMed off for the topic.
    private func pubmedBinding(_ id: UUID, restrict: Bool) -> Binding<Bool> {
        Binding(
            get: { library.settings.topics.first { $0.id == id }.map { $0.usesPubMed && $0.restrictsPubMed == restrict } ?? false },
            set: { on in
                guard let i = library.settings.topics.firstIndex(where: { $0.id == id }) else { return }
                library.settings.topics[i].usesPubMedSetting = on
                if on { library.settings.topics[i].restrictsPubMedSetting = restrict }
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
                Text("Weekly Journal Fields")
            }

            Section("Skipped papers in “This week”") {
                Picker("Skipped papers", selection: $settings.filteredDisplay) {
                    ForEach(FilteredDisplay.allCases) { Text($0.title).tag($0) }
                }
                .pickerStyle(.segmented)
                .labelsHidden()
            }

            Section {
                // Column titles once, so each row only needs the fields and checkboxes.
                HStack(alignment: .bottom, spacing: 8) {
                    Text("Filter name").frame(width: Col.name, alignment: .leading)
                    Text("Keywords to filter").frame(maxWidth: .infinity, alignment: .leading)
                    HStack(spacing: 0) {
                        slanted("PubMed-All")
                        slanted("PubMed-Select")
                        slanted("bioRxiv")
                        slanted("medRxiv")
                        slanted("arXiv")
                    }
                }
                .padding(.horizontal, Col.inset)
                .padding(.leading, Col.handle + 8)    // the drag handle and the − button sit outside
                .padding(.trailing, Col.remove + 8)   // each filter's box
                .font(.body.weight(.semibold))
                .foregroundStyle(.secondary)
                .listRowSeparator(.hidden)
                // Rows bind by topic id, not by position: a binding into the array by index crashes
                // when a topic is removed while its text field is still on screen.
                ForEach(settings.topics) { topic in
                    HStack(alignment: .center, spacing: 8) {
                    // Drag this to move the filter up or down the list.
                    Image(systemName: "line.3.horizontal")
                        .foregroundStyle(.secondary)
                        .frame(width: Col.handle, height: 30)
                        .contentShape(Rectangle())
                        .help("Drag to reorder")
                        .onDrag {
                            dragging = topic.id
                            return NSItemProvider(item: topic.id.uuidString as NSString, typeIdentifier: TopicDrop.type.identifier)
                        } preview: {
                            Text(topic.name).padding(6).background(.regularMaterial, in: RoundedRectangle(cornerRadius: 6))
                        }
                    // The filter's box: its fields, checkboxes, Test and counts.
                    VStack(alignment: .leading, spacing: 6) {
                        HStack(alignment: .firstTextBaseline, spacing: 8) {
                            TextField("Filter name", text: topicBinding(topic.id, \.name, default: ""), axis: .vertical)
                                .lineLimit(1...3)
                                .labelsHidden().frame(width: Col.name)
                            // Wraps onto more lines so every keyword stays visible.
                            TextField("Keywords to filter", text: topicBinding(topic.id, \.keywords, default: ""), prompt: Text("e.g. mitochondri*, mtDNA"), axis: .vertical)
                                .lineLimit(1...8)
                                .labelsHidden().frame(maxWidth: .infinity)
                            HStack(spacing: 0) {
                                // PubMed-All and PubMed-Select are either/or: ticking one unticks the other.
                                Toggle("PubMed-All", isOn: pubmedBinding(topic.id, restrict: false))
                                    .checkboxToggle().labelsHidden().frame(width: Col.source)
                                    .help("PubMed-All: every journal (the newest \(PubMedClient.allJournalsLimit) a week, last week)")
                                Toggle("PubMed-Select", isOn: pubmedBinding(topic.id, restrict: true))
                                    .checkboxToggle().labelsHidden().frame(width: Col.source)
                                    .help("PubMed-Select: only the journals ticked in the PubMed tab (last week)")
                                Toggle("bioRxiv", isOn: topicBinding(topic.id, \.usesBioRxivSetting, default: true))
                                    .checkboxToggle().labelsHidden().frame(width: Col.source)
                                    .help("bioRxiv: also find this topic's preprints there (last week)")
                                Toggle("medRxiv", isOn: topicBinding(topic.id, \.usesMedRxivSetting, default: true))
                                    .checkboxToggle().labelsHidden().frame(width: Col.source)
                                    .help("medRxiv: also find this topic's preprints there (last week)")
                                Toggle("arXiv", isOn: topicBinding(topic.id, \.usesArXivSetting, default: true))
                                    .checkboxToggle().labelsHidden().frame(width: Col.source)
                                    .help("arXiv: also find this topic's preprints there (last week)")
                            }
                        }
                        HStack(spacing: 10) {
                            Button("Test") { Task { await test(topic.id) } }
                                .controlSize(.small)
                                .disabled(topic.terms.isEmpty || testing.contains(topic.id))
                                .help("Count last week's papers for these keywords in each source")
                            Spacer(minLength: 0)
                        }
                        .font(.callout)
                        .foregroundStyle(.secondary)
                        TopicTestLine(topic: topic, counts: counts[topic.id], testing: testing.contains(topic.id))
                    }
                    .padding(Col.inset)
                    .background(.quaternary.opacity(0.5), in: RoundedRectangle(cornerRadius: 8))
                    // Outside the box, away from Test, so it isn't clicked by accident.
                    Button(role: .destructive) {
                        let id = topic.id
                        // Next turn of the run loop, so the row's fields let go of it first.
                        DispatchQueue.main.async { library.settings.topics.removeAll { $0.id == id } }
                    } label: { Image(systemName: "minus.circle") }
                    .buttonStyle(.borderless)
                    .frame(width: Col.remove)
                    .help("Remove this filter")
                    }
                    .listRowSeparator(.hidden)
                    .onDrop(of: [TopicDrop.type], delegate: TopicDrop(target: topic.id, dragging: $dragging) { from, to in
                        var topics = library.settings.topics
                        guard let a = topics.firstIndex(where: { $0.id == from }),
                              let b = topics.firstIndex(where: { $0.id == to }) else { return }
                        topics.move(fromOffsets: [a], toOffset: b > a ? b + 1 : b)
                        withAnimation(.snappy) { library.settings.topics = topics }
                    })
                    .padding(.vertical, 2)
                    // Keywords changed: test once typing pauses, then fetch the topic's papers again.
                    .task(id: topic.keywords) {
                        let id = topic.id
                        guard let before = testedKeywords[id] else { testedKeywords[id] = topic.keywords; return }
                        guard before != topic.keywords else { return }
                        try? await Task.sleep(for: .seconds(1.5))
                        guard !Task.isCancelled else { return }
                        await test(id)
                        try? await Task.sleep(for: .seconds(3))   // arXiv asks for a pause between requests
                        await library.reloadTopic(id)
                    }
                    // Sources or PubMed scope changed: fetch the topic's papers again.
                    .onChange(of: "\(topic.usesPubMed)\(topic.usesBioRxiv)\(topic.usesMedRxiv)\(topic.usesArXiv)\(topic.restrictsPubMed)") { _, _ in
                        Task { await library.reloadTopic(topic.id) }
                    }
                }
                Button("Add topic") { settings.topics.append(TopicGroup(name: "New topic", keywords: "")) }
            } header: {
                Text("Topics")
            } footer: {
                Text("Comma-separated. End a word with * to match any ending.")
                    .font(.caption).foregroundStyle(.secondary)
            }
        }
        .formStyle(.grouped)
    }
}

/// Under a topic: last week's counts from each source, with a nudge when PubMed brings too many
/// (over 100 a week) or very few from the select journals.
private struct TopicTestLine: View {
    let topic: TopicGroup
    let counts: Library.TopicCounts?
    let testing: Bool

    var body: some View {
        if let c = counts {
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text("Last week: " + parts(c).joined(separator: " · "))
                    if testing { ProgressView().controlSize(.mini) }
                }
                .font(.caption).foregroundStyle(.secondary)
                if let hint = hint(c) {
                    Label(hint.text, systemImage: hint.warn ? "exclamationmark.triangle" : "lightbulb")
                        .font(.caption)
                        .foregroundStyle(hint.warn ? Color.orange : .secondary)
                }
            }
        }
    }

    /// A count, "…" while it's still coming, "—" if that source didn't answer.
    private func n(_ c: Library.TopicCounts, _ s: Library.TopicCounts.Source) -> String {
        if c.pending.contains(s) { return "…" }
        return c[s].map { $0.formatted() } ?? "—"
    }

    private func parts(_ c: Library.TopicCounts) -> [String] {
        var out: [String] = []
        if topic.usesPubMed { out.append("PubMed \(n(c, .pubmedSelect)) in select journals, \(n(c, .pubmedAll)) in all") }
        if topic.usesBioRxiv { out.append("bioRxiv \(n(c, .biorxiv))") }
        if topic.usesMedRxiv { out.append("medRxiv \(n(c, .medrxiv))") }
        if topic.usesArXiv { out.append("arXiv \(n(c, .arxiv))") }
        return out.isEmpty ? ["no sources ticked"] : out
    }

    private func hint(_ c: Library.TopicCounts) -> (text: String, warn: Bool)? {
        guard topic.usesPubMed, let all = c[.pubmedAll] else { return nil }
        let limit = PubMedClient.allJournalsLimit
        if !topic.restrictsPubMed, all > limit {
            return ("Over \(limit) PubMed papers a week; only the newest \(limit) are kept. Try PubMed-Select.", true)
        }
        if topic.restrictsPubMed, let select = c[.pubmedSelect], select <= 3, all > select, all <= limit {
            return ("Rare in your select journals. Use PubMed-All to get all \(all).", false)
        }
        return nil
    }
}

// MARK: - Update times

/// One source's weekly check times (Settings ▸ Data ▸ Update Times): a day and hour per line,
/// + to add another, − to remove one, Default to go back to the built-in times.
private struct ScheduleEditor: View {
    @Environment(Library.self) private var library
    let source: String

    private var key: String { UpdateSchedule.scheduleKey(source) }
    private var isCustom: Bool { !(library.settings.updateSchedules[key] ?? []).isEmpty }
    private var slots: [UpdateSchedule.Slot] {
        let custom = library.settings.updateSchedules[key] ?? []
        return custom.isEmpty ? UpdateSchedule.defaultSlots(source) : custom
    }
    private func set(_ new: [UpdateSchedule.Slot]) {
        library.settings.updateSchedules[key] = new == UpdateSchedule.defaultSlots(source) ? nil : new
    }

    var body: some View {
        let days = Calendar.current.weekdaySymbols
        VStack(alignment: .trailing, spacing: 4) {
            ForEach(Array(slots.enumerated()), id: \.offset) { i, slot in
                HStack(spacing: 6) {
                    Picker("Day", selection: Binding(get: { slot.weekday }, set: { var s = slots; s[i].weekday = $0; set(s) })) {
                        ForEach(1...7, id: \.self) { Text(days[$0 - 1]).tag($0) }
                    }
                    .labelsHidden().fixedSize()
                    Picker("Time", selection: Binding(get: { slot.hour }, set: { var s = slots; s[i].hour = $0; set(s) })) {
                        ForEach(0..<24, id: \.self) { Text(String(format: "%02d:00", $0)).tag($0) }
                    }
                    .labelsHidden().fixedSize()
                    Button { var s = slots; s.remove(at: i); set(s) } label: { Image(systemName: "minus.circle") }
                        .buttonStyle(.borderless)
                        .disabled(slots.count == 1)
                        .help("Remove this time")
                }
            }
            HStack(spacing: 10) {
                if isCustom {
                    Button("Default") { library.settings.updateSchedules[key] = nil }
                        .buttonStyle(.link)
                        .help("Back to " + UpdateSchedule.describe(UpdateSchedule.defaultSlots(source)))
                }
                Button { var s = slots; s.append(s.last ?? .init(weekday: 1, hour: 9)); set(s) } label: { Image(systemName: "plus.circle") }
                    .buttonStyle(.borderless)
                    .disabled(slots.count >= 7)
                    .help("Add another check time")
            }
            .font(.callout)
        }
    }
}

// MARK: - Email

/// What "Email…" puts in a new draft's subject and body. Fields in braces are filled in from the paper.
private struct EmailSettings: View {
    @Environment(Library.self) private var library

    /// A paper to preview the templates with: the newest one in the weekly lists.
    private var sample: Paper? {
        library.papers.first ?? library.allPubmedPapers.first ?? library.allBioRxivPapers.first ?? library.allMedRxivPapers.first ?? library.allArXivPapers.first
    }

    var body: some View {
        @Bindable var settings = library.settings
        Form {
            Section {
                TextField("Subject", text: $settings.emailSubject, prompt: Text(EmailTemplate.defaultSubject), axis: .vertical)
                    .lineLimit(1...3)
                    .labelsHidden()
                insertMenu(into: $settings.emailSubject, separator: " ")
            } header: {
                Text("Subject")
            }

            Section {
                TextEditor(text: $settings.emailBody)
                    .font(.body)
                    .frame(minHeight: 120)
                    .scrollContentBackground(.hidden)
                insertMenu(into: $settings.emailBody, separator: "\n")
            } header: {
                Text("Body")
            }

            Section("Preview") {
                if let p = sample {
                    LabeledContent("Subject") {
                        Text(EmailTemplate.subject(p, library: library)).textSelection(.enabled)
                    }
                    LabeledContent("Body") {
                        Text(EmailTemplate.body(p, library: library))
                            .lineLimit(12)
                            .textSelection(.enabled)
                    }
                } else {
                    Text("A preview appears once this week's papers have loaded.")
                        .foregroundStyle(.secondary)
                }
            }

            Section {
                Button("Restore Defaults") {
                    settings.emailSubject = EmailTemplate.defaultSubject
                    settings.emailBody = EmailTemplate.defaultBody
                }
                .disabled(settings.emailSubject == EmailTemplate.defaultSubject && settings.emailBody == EmailTemplate.defaultBody)
            }
        }
        .formStyle(.grouped)
    }

    /// "Insert Field" menu: adds the field at the end of the subject or body, on its own word or line.
    private func insertMenu(into text: Binding<String>, separator: String) -> some View {
        Menu("Insert Field") {
            ForEach(EmailTemplate.fields) { f in
                Button(f.label) {
                    let t = text.wrappedValue
                    text.wrappedValue = t + (t.isEmpty || t.hasSuffix(separator) ? "" : separator) + f.token
                }
            }
        }
        .fixedSize()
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
            }
            #if os(iOS)
            Section {
                Toggle("Draw with a finger too", isOn: $fingerDrawing)
            } header: {
                Text("Apple Pencil")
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
                VStack(alignment: .leading, spacing: 6) {
                    Text("News from")
                    if library.enabledJournals.isEmpty {
                        Text("Tick journals in the Data tab first.")
                            .font(.caption).foregroundStyle(.secondary)
                            .padding(.leading, 20)
                    }
                    ForEach(library.enabledJournals, id: \.self) { journal in
                        Toggle(journal.name, isOn: Binding(
                            get: { settings.widgetJournals.contains(journal) },
                            set: { on in
                                if on { settings.widgetJournals.insert(journal) } else { settings.widgetJournals.remove(journal) }
                            }))
                            .padding(.leading, 20)
                    }
                    Text("Shows each issue's news and other non-research pages, unfiltered.")
                        .font(.caption).foregroundStyle(.secondary)
                }
                PaperSelectionEditor(title: "Show papers from", selection: $settings.widgetSelection, topics: settings.topics)
                Picker("Change paper every", selection: $settings.rotationMinutes) {
                    Text("15 minutes").tag(15)
                    Text("30 minutes").tag(30)
                    Text("Hour").tag(60)
                    Text("2 hours").tag(120)
                }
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
                Text("AI summaries (✦) can get details wrong.")
                    .font(.caption).foregroundStyle(.secondary)
            }

        }
        .formStyle(.grouped)
        .onChange(of: settings.widgetSelection) { _, _ in
            library.publishWidget()
            Task { await library.generateAISummariesIfNeeded() }
        }
        .onChange(of: settings.rotationMinutes) { _, _ in library.publishWidget() }
        .onChange(of: settings.widgetJournals) { _, _ in
            library.publishWidget()
            Task { await library.generateAISummariesIfNeeded() }
        }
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
                    Text("Tick People or a topic.")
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
                    ForEach(PubMedCatalog.groups, id: \.name) { group in
                        DisclosureGroup {
                            // In one left-aligned column (a checkbox row on its own sat in the middle).
                            VStack(alignment: .leading, spacing: 4) {
                                ForEach(group.journals, id: \.self) { journal in
                                    Toggle(journal, isOn: Binding(
                                        get: { !settings.pubmedJournalsOff.contains(journal) },
                                        set: { on in
                                            if on { settings.pubmedJournalsOff.remove(journal) } else { settings.pubmedJournalsOff.insert(journal) }
                                        }))
                                        .checkboxToggle()
                                }
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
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
                    Text("Select PubMed Journals (\(settings.activePubmedJournals.count) on)")
                } footer: {
                    Text(settings.pubmedEnabled ? "PubMed abbreviations, e.g. “Mol Metab”." : "PubMed is off (Data).")
                        .font(.caption).foregroundStyle(.secondary)
                }
        }
        .formStyle(.grouped)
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
                    Text("No one yet.").foregroundStyle(.secondary)
                }
                ForEach(settings.peopleByFirstName) { person in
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
            } header: {
                Text("Following")
            }

            Section {
                Toggle("Only search the chosen PubMed journals", isOn: $settings.peopleChosenJournalsOnly)
                Picker("Show their papers from", selection: $settings.peopleRange) {
                    ForEach(PeopleRange.allCases) { Text($0.title).tag($0) }
                }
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
                Text("OpenAlex also finds papers missing the ORCID iD. Slower; may add a namesake's paper.")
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
                    Text("Not a valid ORCID iD.")
                        .font(.caption).foregroundStyle(.red)
                } else if manualORCIDValid != nil {
                    Text("Using this ORCID iD.").font(.caption).foregroundStyle(.secondary)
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
                        Text("No ORCID record. Will follow by name.")
                            .font(.callout).foregroundStyle(.secondary)
                    } else {
                        let trimmedAffiliation = affiliation.trimmingCharacters(in: .whitespaces)
                        if selectedORCID != nil && candidates.count == 1 {
                            Text("One ORCID record found and selected.").font(.caption).foregroundStyle(.secondary)
                        } else if selectedORCID != nil {
                            Text("Matched “\(trimmedAffiliation)”. Check it's right.").font(.caption).foregroundStyle(.secondary)
                        } else if !trimmedAffiliation.isEmpty && !candidates.contains(where: \.matchesAffiliation) {
                            Text("No match for “\(trimmedAffiliation)”. All records:")
                                .font(.caption).foregroundStyle(.orange)
                        } else if total > candidates.count {
                            Text("\(total) records. ✓ = affiliation match.")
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

/// Reordering topics in Settings ▸ Filters: the dragged topic moves into the place of the one it's over,
/// live, so the list shows the new order before the drop. The private type keeps text fields from
/// taking the drop.
private struct TopicDrop: DropDelegate {
    // A dynamic type: nothing outside this list (or another app) understands it.
    static let type = UTType(tag: "weeklypapers-topic-row", tagClass: .filenameExtension, conformingTo: .data)!
    let target: UUID
    @Binding var dragging: UUID?
    let move: (_ from: UUID, _ to: UUID) -> Void

    func dropEntered(info: DropInfo) {
        guard let from = dragging, from != target else { return }
        move(from, target)
    }
    func dropUpdated(info: DropInfo) -> DropProposal? { DropProposal(operation: .move) }
    func performDrop(info: DropInfo) -> Bool {
        dragging = nil
        return true
    }
}

#if os(macOS)
/// Clears the Settings window's first responder when it opens and whenever `trigger` changes, so the
/// first text field (a topic name, the Nature key) isn't selected on its own.
private struct NoInitialFocus<T: Equatable>: NSViewRepresentable {
    let trigger: T

    final class Coordinator { var last: T? }
    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeNSView(context: Context) -> NSView { Probe() }
    func updateNSView(_ view: NSView, context: Context) {
        guard context.coordinator.last != trigger else { return }
        context.coordinator.last = trigger
        (view as? Probe)?.clearSoon()
    }

    final class Probe: NSView {
        override func viewDidMoveToWindow() {
            super.viewDidMoveToWindow()
            clearSoon()
        }
        func clearSoon() {
            // After AppKit has picked its own first responder for the window or the new tab.
            // Right away, and once more in case the window only now became key.
            for delay in [0.0, 0.15] {
                DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
                    guard let window = self?.window, window.firstResponder is NSTextView else { return }
                    window.makeFirstResponder(nil)
                }
            }
        }
    }
}
#endif
