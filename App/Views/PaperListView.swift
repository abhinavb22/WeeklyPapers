import SwiftUI

struct PaperListView: View {
    @Environment(Library.self) private var library
    @Environment(\.openWindow) private var openWindow
    @Environment(\.openPaper) private var openPaper
    let item: SidebarItem
    let search: String
    @Bindable var filters: ListFilters
    @State private var newLabelFor: Paper?
    @State private var showNewLabel = false
    @State private var renamingLabel: String?
    /// A saved paper about to leave Collections (its PDF would go to the Trash): asks first.
    @State private var removing: Paper?
    @State private var manageFilesFor: Paper?   // right-click ▸ Manage Files…
    @State private var dropTarget: String?   // the row files are being dragged over (main PDF / supplementary files)

    private var isWeekly: Bool { item.isWeekly }
    private var isPeople: Bool { item == .people }
    /// Weekly and People rows get the bookmark, ? and ✕ buttons and the auto tags.
    private var hasTriage: Bool { isWeekly || isPeople }

    private struct Entry: Identifiable {
        let paper: Paper
        let dimmed: Bool
        var id: String { paper.id }
    }

    /// Weekly papers for the selected row, before topic, type and search filters.
    private var weeklyPapers: [Entry] {
        let hide = library.settings.filteredDisplay == .hide
        var list: [Paper]
        switch item {
        case .journal(.pubmed): list = library.allPubmedPapers
        case .journal(.biorxiv): list = library.allBioRxivPapers
        case .journal(.medrxiv): list = library.allMedRxivPapers
        case .journal(.arxiv): list = library.allArXivPapers
        case .weeklyPeople: list = library.weeklyPeoplePapers
        case .journal(let j): list = library.papers.filter { $0.journal == j }
        default: list = library.allWeeklyPapers
        }
        // "Come back later" papers stay after their issue moves on.
        list += library.laterPapers.values.sorted { $0.date > $1.date }.filter { p in
            if case .journal(let j) = item { return p.journal == j }
            return true
        }
        var seen = Set<String>()
        return list.filter { seen.insert($0.id).inserted }.compactMap { p in
            library.passesFieldFilter(p) || library.isRestored(p) ? Entry(paper: p, dimmed: false) : (hide ? nil : Entry(paper: p, dimmed: true))
        }
    }

    /// Topic filter: a paper passes if it matches any chosen topic (or "people").
    private func passesTopics(_ p: Paper) -> Bool {
        let chosen = filters.topics
        guard !chosen.isEmpty else { return true }
        return chosen.contains { key in
            if key == TopicFilterBar.people { return !library.matchedPeople(p).isEmpty }
            guard let id = UUID(uuidString: key), let t = library.settings.topic(id) else { return false }
            return library.matches(t, p) || library.pubmedPapers(for: t).contains { $0.id == p.id }
                || library.biorxivPapers(for: t).contains { $0.id == p.id }
                || library.medrxivPapers(for: t).contains { $0.id == p.id }
                || library.arxivPapers(for: t).contains { $0.id == p.id }
        }
    }

    private var collectionPapers: [Entry] {
        var list = filters.savedOnly ? library.allSavedPapers : library.allCollected
        let chosen = filters.labels.intersection(library.labels)
        if filters.noLabel {
            list = list.filter { library.labels(of: $0).isEmpty }
        } else if !chosen.isEmpty {
            // A group matches papers with any label inside it.
            list = list.filter { p in
                filters.labelsMatchAll ? chosen.allSatisfy { library.paper(p, isIn: $0) }
                                       : chosen.contains { library.paper(p, isIn: $0) }
            }
        }
        return list.map { Entry(paper: $0, dimmed: false) }
    }

    private func searched(_ list: [Entry]) -> [Entry] {
        let q = search.trimmingCharacters(in: .whitespaces)
        guard !q.isEmpty else { return list }
        return list.filter { library.searchableText($0.paper).localizedCaseInsensitiveContains(q) }
    }

    private var subtitle: String {
        switch item {
        case .collections: return "\(library.collected.count) papers · \(library.allSavedPapers.count) saved"
        case .people:
            // Short: macOS also shows the subtitle next to the window's name (Dock menu, Window menu),
            // and the names are already in the chips under the toolbar.
            let n = library.settings.people.count
            return "\(n) \(n == 1 ? "person" : "people") · " + library.settings.peopleRange.title
                + (library.isLoadingPeople ? " · updating…" : "")
        case .imports, .readingList, .notes: return ""
        case .journal(.biorxiv): return "Preprints for your topics · last 7 days · via Europe PMC"
        case .journal(.medrxiv): return "Preprints for your topics · last 7 days · via Europe PMC"
        case .weeklyPeople:
            let week = UpdateSchedule.lastWeek()
            let f = DateFormatter(); f.dateFormat = "d MMM"
            return "First listed \(f.string(from: week.from))–\(f.string(from: week.to)) · via Europe PMC"
                + (library.settings.peopleOpenAlex ? " + OpenAlex" : "") + (library.isLoadingPeople ? " · updating…" : "")
        case .journal(.arxiv): return "Preprints for your topics · last 7 days · via arXiv"
        case .journal(.pubmed):
            return "Your topics · last 7 days · \(library.settings.activePubmedJournals.count) chosen journals"
        case .journal(let j):
            return library.issues[j].map { "\($0.label) · \($0.shortDate)" } ?? ""
        case .weekly:
            var parts = library.enabledJournals.compactMap { j in library.issues[j].map { "\(j.name) \($0.shortDate)" } }
            // Many journals ticked: name three, count the rest, to keep the window's name short.
            if parts.count > 3 { parts = Array(parts.prefix(3)) + ["\(parts.count - 3) more"] }
            if !library.allPubmedPapers.isEmpty { parts.append("PubMed") }
            if !library.allBioRxivPapers.isEmpty { parts.append("bioRxiv") }
            if !library.allMedRxivPapers.isEmpty { parts.append("medRxiv") }
            if !library.allArXivPapers.isEmpty { parts.append("arXiv") }
            if !library.weeklyPeoplePapers.isEmpty { parts.append("People") }
            return parts.joined(separator: " · ")
        }
    }

    private var title: String {
        switch item {
        case .weekly: "Weekly"
        case .journal(let j): j.name
        case .collections: "Collections"
        case .people: "People"
        case .weeklyPeople: "People this week"
        case .imports: "Imports"
        case .readingList: "My reading list"
        case .notes: "Notes"
        }
    }

    @State private var showCitationExport = false

    var body: some View {
        let unfiltered = isWeekly ? searched(weeklyPapers)
            : isPeople ? searched(library.allPeoplePapers.map { Entry(paper: $0, dimmed: false) })
            : searched(collectionPapers)
        let chosenPeople = filters.people.intersection(library.settings.people.map(\.id))
        let base = isWeekly ? unfiltered.filter { passesTopics($0.paper) }
            : isPeople && !chosenPeople.isEmpty
                ? unfiltered.filter { e in library.matchedPeople(e.paper).contains { chosenPeople.contains($0.id) } }
            : unfiltered
        let shown = library.settings.listTypes
        let all = base.filter { shown.contains(library.contentType($0.paper)) }
        VStack(spacing: 0) {
            TypeFilterBar(counts: Dictionary(grouping: base, by: { library.contentType($0.paper) }).mapValues(\.count))
                .tourAnchor("list.types")
            Divider()
            if isWeekly {
                TopicFilterBar(selected: $filters.topics, papers: unfiltered.map(\.paper), passes: { key, p in
                    if key == TopicFilterBar.people { return !library.matchedPeople(p).isEmpty }
                    guard let id = UUID(uuidString: key), let t = library.settings.topic(id) else { return false }
                    return library.matches(t, p) || library.pubmedPapers(for: t).contains { $0.id == p.id }
                        || library.biorxivPapers(for: t).contains { $0.id == p.id }
                        || library.medrxivPapers(for: t).contains { $0.id == p.id }
                        || library.arxivPapers(for: t).contains { $0.id == p.id }
                })
                .tourAnchor("list.topics")
                Divider()
            } else if isPeople {
                PeopleFilterBar(selected: $filters.people, papers: unfiltered.map(\.paper))
                    .tourAnchor("list.people")
                Divider()
            } else {
                LabelFilterBar(selected: $filters.labels, savedOnly: $filters.savedOnly,
                               matchAll: $filters.labelsMatchAll, noLabel: $filters.noLabel, current: all.map(\.paper),
                               onRename: { renamingLabel = $0 })
                    .tourAnchor("list.labels")
                Divider()
            }
            if item == .journal(.cell) {
                CellFullIssueBar()
                Divider()
            }
            content(all)
        }
        .background(Palette.page)
        .environment(\.tourRowID, all.first?.paper.id)   // the row the ? tour points at
        .navigationTitle(title)
        .platformSubtitle(subtitle)
        .toolbar {
            if item == .collections && Platform.isMac {
                ToolbarItem {
                    Button { showCitationExport = true } label: { Label("Export Citations…", systemImage: "quote.opening") }
                        .help("Export citations for the papers shown (or all of Collections) as RIS or BibTeX for EndNote, Zotero and others, or as a Nature, Cell, Science, APA or NLM reference list")
                        .tourAnchor("collections.citations")
                }
            }
            ToolbarItem { TourButton(tour: Tours.forList(item)) }
        }
        #if os(macOS)
        .sheet(item: $manageFilesFor) { p in ManageFilesSheet(paper: p).environment(library) }
        .sheet(isPresented: $showCitationExport) {
            CitationExportSheet(shown: all.map(\.paper), all: library.allCollected) { showCitationExport = false }
        }
        #endif
        .newLabelAlert(isPresented: $showNewLabel, paper: newLabelFor)
        .renameLabelAlert($renamingLabel)
        .onChange(of: library.labels) { _, labels in filters.labels.formIntersection(labels) }
        .alert("Remove from Collections?", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } })) {
            Button("Remove and move PDF to Trash", role: .destructive) {
                if let p = removing { library.removeFromCollection(p) }
                removing = nil
            }
            Button("Cancel", role: .cancel) { removing = nil }
        } message: {
            Text("This paper is saved. Saved papers are part of Collections, so its PDF will go to the Trash and its labels will be removed.")
        }
    }

    /// The bookmark button and menu item: add to Collections, or take out (asking first for saved papers).
    private func toggleCollected(_ p: Paper) {
        if !library.isCollected(p) { library.addToCollection(p) }
        else if library.isSaved(p) { removing = p }
        else { library.removeFromCollection(p) }
    }

    @ViewBuilder private func content(_ all: [Entry]) -> some View {
        Group {
            if item == .collections && all.isEmpty && filters.noLabel {
                ContentUnavailableView("Every paper has a label", systemImage: "checkmark.seal",
                                       description: Text(filters.savedOnly ? "All your saved papers are labelled." : "Nothing in Collections is waiting for a label."))
            } else if item == .collections && all.isEmpty && filters.savedOnly && filters.labels.isEmpty {
                ContentUnavailableView("Nothing saved yet", systemImage: "folder",
                                       description: Text("Use Save file in the reader, or right-click a paper and choose Save File."))
            } else if item == .collections && all.isEmpty {
                if !filters.labels.isEmpty {
                    ContentUnavailableView("No papers with these labels", systemImage: "tag",
                                           description: Text("Right-click a paper and choose Labels to add one."))
                } else {
                    ContentUnavailableView("Your collection is empty", systemImage: "bookmark",
                                           description: Text("Click the bookmark next to a paper in Weekly. Saving a paper adds it here too."))
                }
            } else if isWeekly && library.awaitingIssues && ![.journal(.pubmed), .journal(.biorxiv), .journal(.medrxiv), .journal(.arxiv), .weeklyPeople].contains(item) {
                if library.isRefreshing {
                    ProgressView("Loading this week's issues…")
                } else {
                    ContentUnavailableView("No issue loaded", systemImage: "wifi.exclamationmark",
                                           description: Text(library.lastError ?? "Press Refresh to load this week's issues."))
                }
            } else if all.isEmpty {
                ContentUnavailableView("Nothing here", systemImage: "line.3.horizontal.decrease.circle",
                                       description: Text(filters.topics.isEmpty
                                                         ? "No papers match. Try turning on more types above."
                                                         : "No papers match the chosen topics. Click Show all above."))
            } else {
                List {
                    if hasTriage { notices }
                    let later = hasTriage ? all.filter { library.isLater($0.paper) } : []
                    let dismissed = hasTriage ? all.filter { library.isDismissed($0.paper) } : []
                    let removing = item == .collections ? all.filter { library.isRemoving($0.paper) } : []
                    let set = Set((later + dismissed + removing).map(\.id))
                    let rest = all.filter { !set.contains($0.id) }
                    if !later.isEmpty {
                        Section {
                            ForEach(later) { row($0, dimmed: false) }
                        } header: {
                            SectionHeader(title: "Come back later", count: later.count, symbol: "questionmark.circle.fill", color: .blue)
                        }
                    }
                    // Papers that pass the field filters, grouped by type…
                    ForEach(ContentType.allCases) { type in
                        let group = rest.filter { !$0.dimmed && library.contentType($0.paper) == type }
                        if !group.isEmpty {
                            Section {
                                ForEach(group) { row($0) }
                            } header: {
                                SectionHeader(title: type.title, count: group.count, symbol: type.symbol, color: type.color)
                            }
                        }
                    }
                    // …then everything set aside, in one dimmed pile at the end: papers you dismissed
                    // with ✕ and papers your field filters skipped (↩ brings either back).
                    let skipped = ContentType.allCases.flatMap { type in
                        rest.filter { $0.dimmed && library.contentType($0.paper) == type }
                    }
                    let pile = dismissed + skipped
                    if !pile.isEmpty {
                        Section {
                            ForEach(pile) { row($0, dimmed: true) }
                        } header: {
                            SectionHeader(title: "Dismissed", count: pile.count, symbol: "xmark.circle", color: .gray)
                        }
                    }
                    // Collections: papers removed with ✕, kept dimmed for a week, then gone.
                    if !removing.isEmpty {
                        Section {
                            ForEach(removing) { row($0, dimmed: true) }
                        } header: {
                            SectionHeader(title: "Removed · deleted after a week", count: removing.count, symbol: "xmark.circle", color: .gray)
                        }
                    }
                }
                .listStyle(.inset)
                .scrollContentBackground(.hidden)
                .background(Palette.page)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    @ViewBuilder private var notices: some View {
        if let error = library.lastError {
            Label(error, systemImage: "exclamationmark.triangle").foregroundStyle(.orange)
        }
        if let error = library.pubmedError {
            Label(error, systemImage: "exclamationmark.triangle").foregroundStyle(.orange)
        }
        if let error = library.biorxivError {
            Label(error, systemImage: "exclamationmark.triangle").foregroundStyle(.orange)
        }
        if let error = library.medrxivError {
            Label(error, systemImage: "exclamationmark.triangle").foregroundStyle(.orange)
        }
        if let error = library.arxivError {
            Label(error, systemImage: "exclamationmark.triangle").foregroundStyle(.orange)
        }
        if let error = library.peopleError {
            Label(error, systemImage: "exclamationmark.triangle").foregroundStyle(.orange)
        }
        if isPeople, let note = library.peopleOpenAlexNote {
            Label(note, systemImage: "exclamationmark.triangle").foregroundStyle(.orange)
        }
        if let note = library.abstractsError {
            HStack {
                Label(note, systemImage: "text.alignleft").foregroundStyle(.secondary)
                Spacer()
                SettingsButton { Text("Open Settings") }
            }
        }
    }

    private func row(_ e: Entry, dimmed: Bool? = nil) -> some View {
        PaperRow(paper: e.paper, weekly: hasTriage, skipped: hasTriage && e.dimmed, toggleCollected: toggleCollected,
                 newLabel: { newLabelFor = $0; showNewLabel = true })
            .opacity((dimmed ?? e.dimmed) ? 0.4 : 1)
            .contentShape(Rectangle())
            .contextMenu { menu(for: e.paper) }
            // Drop files on a paper: its main PDF (when it has none) and/or supplementary files.
            .dropDestination(for: URL.self) { urls, _ in
                library.handleDrop(urls, on: e.paper)
            } isTargeted: { on in
                if on { dropTarget = e.paper.id } else if dropTarget == e.paper.id { dropTarget = nil }
            }
            .overlay {
                if dropTarget == e.paper.id {
                    RoundedRectangle(cornerRadius: 6).strokeBorder(Color.accentColor, lineWidth: 2)
                        .overlay(alignment: .bottomTrailing) {
                            Label(library.isSaved(e.paper) ? "Add as supplementary files" : "Add the PDF or supplementary files",
                                  systemImage: library.isSaved(e.paper) ? "paperclip" : "doc.badge.plus")
                                .font(.caption.weight(.medium)).padding(4)
                                .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 4)).padding(6)
                        }
                        .allowsHitTesting(false)
                }
            }
    }

    @ViewBuilder private func menu(for p: Paper) -> some View {
        Button("Open") { openPaper(p.id) }
        Button(library.isCollected(p) ? "Remove from Collections…" : "Add to Collections") { toggleCollected(p) }
        if !library.isSaved(p) {
            if library.readableFile(for: p) == nil && !p.journal.allowsBackgroundDownload {
                Button("Save File…") { openPaper(p.id) }   // fetched through the regular browser first
            } else {
                Button("Save File") { Task { await library.saveFile(p) } }
            }
        }
        if !hasTriage {
            Menu("Labels") {
                LabelMenuItems(paper: p) { newLabelFor = p; showNewLabel = true }
            }
        }
        Menu("Reassign") {
            // Fix a wrong type: the paper moves to that group, here and everywhere else.
            let current = library.contentType(p)
            ForEach([ContentType.research, .review, .news, .other]) { t in
                Toggle(t.title, isOn: Binding(get: { current == t }, set: { if $0 { library.reassign(p, to: t) } }))
            }
            if library.typeOverride(p) != nil {
                Divider()
                Button("Automatic") { library.reassign(p, to: nil) }
            }
        }
        if let file = library.readableFile(for: p) {
            Button("Show in Finder") { Platform.reveal([file]) }
        }
        Button("Manage Files…") { manageFilesFor = p }
        Button("Add Supplementary Files…") { library.chooseSupplements(for: p) }
        if !library.supplementFiles(for: p).isEmpty {
            Button("Show Supplementary Files in Finder") { library.showSupplements(of: p) }
        }
        Button("Open on \(p.journal.publisherSite)") { Platform.open(p.articleURL) }
        Button("Copy link") {
            Platform.copy(p.articleURL.absoluteString)
        }
        if EmailPaper.isAvailable {
            Button("Email…") { EmailPaper.compose(p, library: library) }
        }
        if library.isSaved(p) {
            Divider()
            Button("Remove from Saved (keep in Collections)") { library.unsave(p) }
        }
    }
}

/// Weekly: one toggle per topic (and People) to narrow the list; any ticked topic matches.
struct TopicFilterBar: View {
    static let people = "people"
    @Environment(Library.self) private var library
    @Binding var selected: Set<String>
    let papers: [Paper]
    let passes: (String, Paper) -> Bool

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                Image(systemName: "number").foregroundStyle(.cyan)
                if library.settings.topics.isEmpty && library.settings.people.isEmpty {
                    Text("No topics yet").foregroundStyle(.secondary)
                }
                ForEach(library.settings.topics) { topic in
                    chip(key: topic.id.uuidString, title: topic.name, color: .cyan)
                }
                if !library.settings.people.isEmpty {
                    chip(key: Self.people, title: "People", color: .purple, symbol: "person.2.fill")
                }
                if !selected.isEmpty {
                    Button("Show all") { selected = [] }.buttonStyle(.borderless)
                }
                Spacer(minLength: 16)
                SettingsButton(tab: .filters) { Label("Edit topics", systemImage: "slider.horizontal.3") }
                    .buttonStyle(.borderless)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 6)
        }
        .onChange(of: library.settings.topics) { _, topics in
            let valid = Set(topics.map(\.id.uuidString) + [Self.people])
            selected.formIntersection(valid)
        }
    }

    private func chip(key: String, title: String, color: Color, symbol: String? = nil) -> some View {
        let count = papers.filter { passes(key, $0) }.count
        return Toggle(isOn: Binding(
            get: { selected.contains(key) },
            set: { on in if on { selected.insert(key) } else { selected.remove(key) } })) {
            if let symbol { Label("\(title)  \(count)", systemImage: symbol) } else { Text("\(title)  \(count)") }
        }
        .toggleStyle(ChipToggleStyle(color: color))
    }
}

/// People: one chip per followed person (with their paper count) to show only their papers;
/// several chosen = papers by any of them.
struct PeopleFilterBar: View {
    @Environment(Library.self) private var library
    @Binding var selected: Set<UUID>
    let papers: [Paper]
    @State private var showPicker = false

    /// "Everyone", one name, or "Vamsi Mootha +2".
    private func summary(_ people: [Person]) -> String {
        let chosen = people.filter { selected.contains($0.id) }
        guard let first = chosen.first else { return "Everyone" }
        return chosen.count == 1 ? first.displayName : "\(first.displayName) +\(chosen.count - 1)"
    }

    var body: some View {
        let people = library.settings.peopleByFirstName
        let counts = Dictionary(papers.flatMap { library.matchedPeople($0).map(\.id) }.map { ($0, 1) }, uniquingKeysWith: +)
        HStack(spacing: 8) {
            Image(systemName: "person.2.fill").foregroundStyle(.purple)
            // One dropdown instead of a chip per person: tick any number of people in it.
            Button { showPicker.toggle() } label: {
                HStack(spacing: 4) {
                    Text(summary(people))
                    Image(systemName: "chevron.down").font(.caption2.weight(.semibold))
                }
            }
            .buttonStyle(ChipButtonStyle(color: .purple, on: !selected.isEmpty))
            .popover(isPresented: $showPicker, arrowEdge: .bottom) {
                VStack(alignment: .leading, spacing: 0) {
                    Toggle("Everyone", isOn: Binding(get: { selected.isEmpty }, set: { if $0 { selected = [] } }))
                        .checkboxToggle()
                        .padding(.horizontal, 12).padding(.vertical, 8)
                    Divider()
                    ScrollView {
                        VStack(alignment: .leading, spacing: 6) {
                            ForEach(people) { person in
                                Toggle(isOn: Binding(
                                    get: { selected.contains(person.id) },
                                    set: { on in if on { selected.insert(person.id) } else { selected.remove(person.id) } })) {
                                    HStack {
                                        Text(person.displayName)
                                        Spacer(minLength: 16)
                                        Text("\(counts[person.id] ?? 0)").monospacedDigit().foregroundStyle(.secondary)
                                    }
                                }
                                .checkboxToggle()
                            }
                        }
                        .padding(12)
                    }
                    .frame(maxHeight: 360)
                }
                .frame(width: 280)
                .fixedSize(horizontal: false, vertical: true)
            }
            if !selected.isEmpty {
                Button("Show all") { selected = [] }.buttonStyle(.borderless)
            }
            Spacer(minLength: 16)
            SettingsButton(tab: .people) { Label("Edit people", systemImage: "slider.horizontal.3") }
                .buttonStyle(.borderless)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 6)
        .onChange(of: library.settings.people) { _, now in selected.formIntersection(now.map(\.id)) }
    }
}

/// A button drawn like a ChipToggleStyle chip (for the People dropdown).
struct ChipButtonStyle: ButtonStyle {
    var color: Color
    var on: Bool

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.callout.weight(on ? .semibold : .regular))
            .foregroundStyle(on ? color : Color.secondary)
            .padding(.horizontal, 10).padding(.vertical, 4)
            .background(Capsule().fill(on ? color.opacity(0.15) : Color.clear))
            .overlay(Capsule().strokeBorder(on ? color : Color.secondary.opacity(0.35), lineWidth: on ? 2 : 1))
            .contentShape(Capsule())
            .opacity(configuration.isPressed ? 0.7 : 1)
    }
}

/// Filter toggle drawn as a chip: when on, a solid coloured outline, tinted fill and bold text;
/// when off, a thin grey outline and grey text, so it's obvious which ones are selected.
struct ChipToggleStyle: ToggleStyle {
    var color: Color

    func makeBody(configuration: Configuration) -> some View {
        let on = configuration.isOn
        return Button { configuration.isOn.toggle() } label: {
            configuration.label
                .font(.callout.weight(on ? .semibold : .regular))
                .foregroundStyle(on ? color : Color.secondary)
                .padding(.horizontal, 10).padding(.vertical, 4)
                .background(Capsule().fill(on ? color.opacity(0.15) : Color.clear))
                .overlay(Capsule().strokeBorder(on ? color : Color.secondary.opacity(0.35), lineWidth: on ? 2 : 1))
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

struct PaperRow: View {
    @Environment(Library.self) private var library
    @Environment(\.openWindow) private var openWindow
    @Environment(\.openPaper) private var openPaper
    @State private var expanded = false
    @State private var hoveringTitle = false
    @State private var hoveringRow = false
    @AppStorage(TitleFont.key) private var titleFontChoice = TitleFont.charter.rawValue   // redraws on change
    let paper: Paper
    /// Weekly: topic/people tags and the bookmark, ? and ✕ buttons. Collections/Saved: your labels.
    var weekly = true
    /// Weekly: skipped by the field filters (shows ↩ instead of ✕).
    var skipped = false
    var toggleCollected: (Paper) -> Void = { _ in }
    /// Asks for a new label name to put on this paper.
    var newLabel: (Paper) -> Void = { _ in }
    @State private var showLabelPicker = false

    @Environment(\.tourRowID) private var tourRowID
    var body: some View {
        let summary = library.summary(for: paper)
        let accent = paper.journal.accent
        let type = library.contentType(paper)
        HStack(alignment: .top, spacing: 12) {
            VStack(alignment: .leading, spacing: 5) {
                HStack(alignment: .top, spacing: 8) {
                // Journal and tags wrap onto a second line when the window is narrow, rather than
                // squeezing each tag into a tall column.
                FlowLayout(spacing: 6, lineSpacing: 4) {
                    Text(paper.displayJournal)
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(accent)
                        .lineLimit(1)
                    // Research articles are the default, so only other types (Review, News…) get a tag.
                    if type != .research {
                        Label(library.typeLabel(paper), systemImage: type.symbol)
                            .font(.caption2.weight(.semibold))
                            .padding(.horizontal, 6).padding(.vertical, 2)
                            .background(Palette.tagFill, in: Capsule())
                            .foregroundStyle(Palette.tagText)
                    }
                    if weekly {
                        // Tags stay neutral; colour belongs to the journal name.
                        if library.isOpenAccess(paper) { Tag(neutral: "Open access") }
                        if paper.journal == .pubmed { Tag(neutral: "PubMed") }
                        ForEach(library.matchedPeople(paper)) { Tag(neutral: $0.displayName, symbol: "person.fill") }
                        ForEach(library.topics(matching: paper)) { Tag(neutral: $0.name, symbol: "number") }
                    } else {
                        if library.isRemoving(paper) {
                            let days = library.daysUntilRemoved(paper)
                            Tag(text: days <= 1 ? "Removed · goes tomorrow" : "Removed · goes in \(days) days", color: .red)
                        }
                        // Your own labels appear only under Collections and Saved.
                        ForEach(library.labels(of: paper), id: \.self) { Tag(text: $0, color: .green) }
                        // "+ Label": tick existing labels or make a new one, right here.
                        Button { showLabelPicker.toggle() } label: {
                            // Same size as the label tags next to it.
                            Text("+ Label")
                                .font(.caption2.weight(.medium))
                                .foregroundStyle(.green)
                                .padding(.horizontal, 5).padding(.vertical, 1)
                                .overlay(Capsule().strokeBorder(Color.green.opacity(0.6), style: StrokeStyle(lineWidth: 1, dash: [3, 2])))
                                .contentShape(Capsule())
                        }
                        .buttonStyle(.plain)
                        .fixedSize()
                        .help("Add or remove labels: type to find one, or type a new one and press Return")
                        .popover(isPresented: $showLabelPicker, arrowEdge: .bottom) {
                            LabelPicker(paper: paper) { showLabelPicker = false }
                        }
                    }
                }
                    // No Spacer: the tags take all the room left, so the date stays on the right.
                    Text(paper.date).font(.caption.monospacedDigit()).foregroundStyle(Palette.authors)
                        .fixedSize()
                        .padding(.top, 2)
                }
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    // The title is a link: hand cursor, underlined, opens the paper.
                    Text(paper.title)
                        .font(Palette.titleFont(17))   // New York unless changed in Settings → Appearance
                        .foregroundStyle(hoveringTitle ? Color.accentColor : Palette.title)
                        .underline(hoveringTitle, color: .accentColor)
                        .linkPointer()
                        .onHover { hoveringTitle = $0 }
                        .textSelection(.enabled)   // drag to select; a click still opens the paper
                        .simultaneousGesture(TapGesture().onEnded { openPaper(paper.id) })
                        .help("Open the paper")
                    // Collections: show the PDF in Finder (Papers/ copy, or the tmp/ one if not saved).
                    if !weekly, let file = library.readableFile(for: paper) {
                        Button { Platform.reveal([file]) } label: {
                            Image(systemName: "folder")
                                .font(.system(size: 12, weight: .medium))
                                .foregroundStyle(Palette.authors)
                        }
                        .buttonStyle(.borderless)
                        .linkPointer()
                        .quietAction(active: false, hovered: hoveringRow)
                        .help("Open in Finder")
                    }
                    CopyCitationButton(paper: paper, hovered: hoveringRow)
                }
                if !weekly, let mine = library.noteSummary(for: paper) {
                    UserSummaryView(text: mine)
                }
                if !summary.text.isEmpty {
                    HStack(alignment: .firstTextBaseline, spacing: 4) {
                        if summary.isAI { Image(systemName: "sparkles").foregroundStyle(.purple).help("Apple Intelligence summary") }
                        // Click the description to show all of it (and again to fold it back).
                        Text(summary.text)
                            .font(.system(size: 13))
                            .foregroundStyle(Palette.abstract)
                            .lineSpacing(2.5)
                            .lineLimit(expanded ? nil : 2)
                            .fixedSize(horizontal: false, vertical: expanded)
                            .contentShape(Rectangle())
                            .textSelection(.enabled)   // drag to select; a click still expands it
                            .simultaneousGesture(TapGesture().onEnded { expanded.toggle() })   // no animation: grows downward
                            .help(expanded ? "Show less" : "Show the full description")
                    }
                    .frame(maxWidth: Palette.abstractWidth, alignment: .leading)   // ~72 characters per line
                }
                if !paper.authors.isEmpty {
                    // Folded: one line, trimmed with an ellipsis. Expanded with the description: every author.
                    HStack(alignment: expanded ? .firstTextBaseline : .center, spacing: 4) {
                        Image(systemName: "person.2.fill").font(.system(size: 9)).foregroundStyle(Palette.authors)
                        Text(paper.authors.joined(separator: ", "))
                            .font(.system(size: 11))
                            .foregroundStyle(Palette.authors)
                            .lineSpacing(1.5)
                            .lineLimit(expanded ? nil : 1)
                            .fixedSize(horizontal: false, vertical: expanded)
                            .contentShape(Rectangle())
                            .textSelection(.enabled)   // drag to select; a click still expands it
                            .simultaneousGesture(TapGesture().onEnded { expanded.toggle() })
                            .help(expanded ? "Show less" : "Show every author")
                    }
                    .frame(maxWidth: Palette.abstractWidth, alignment: .leading)
                }
                SupplementLink(paper: paper)
            }
            // All actions together on the right: dimmed to 40% until the row is hovered; an action that's
            // "on" (collected, come back later, on the reading list…) stays at full strength in its colour.
            HStack(spacing: 6) {
                if weekly {
                    CollectButton(paper: paper, action: toggleCollected)
                    TriageButtons(paper: paper, skipped: skipped)
                } else {
                    DOIButton(paper: paper)
                    ReadingListButton(paper: paper)
                    RemoveButton(paper: paper)
                }
                // Fixed slots, so the status icon and envelope line up in columns on every row.
                ZStack {
                    Color.clear
                    StatusIcon(paper: paper)
                }
                .frame(width: 22, height: 22)
                ZStack {
                    Color.clear
                    if EmailPaper.isAvailable {
                        Button { EmailPaper.compose(paper, library: library) } label: {
                            Image(systemName: "envelope").foregroundStyle(Palette.abstract)
                        }
                        .quietAction(active: false, hovered: hoveringRow)
                        .help(library.isOpenAccess(paper) && library.readableFile(for: paper) != nil
                              ? "Email: new draft with the PDF attached (open access)"
                              : "Email: new draft with the DOI link")
                    }
                }
                .frame(width: 22, height: 22)
            }
            .buttonStyle(.borderless)
            .font(.title3)
            .frame(height: 22)
            .environment(\.rowHovered, hoveringRow)
            .tourAnchor(paper.id == tourRowID ? "list.actions" : nil)
        }
        .padding(.vertical, 8)
        .padding(.horizontal, 6)
        .tourAnchor(paper.id == tourRowID ? "list.row" : nil)
        .contentShape(Rectangle())
        .onHover { hoveringRow = $0 }
        // Row hover surface (and slate dividers) make the list feel interactive.
        .listRowBackground(
            RoundedRectangle(cornerRadius: 8)
                .fill(hoveringRow ? Palette.rowHover : Color.clear)
                .padding(.horizontal, 4)
        )
        .listRowSeparatorTint(Palette.divider)
    }
}

/// Bookmark: add to Collections (filled orange when collected). Click again to take it out.
struct CollectButton: View {
    @Environment(Library.self) private var library
    @Environment(\.rowHovered) private var hovered
    let paper: Paper
    let action: (Paper) -> Void

    var body: some View {
        let on = library.isCollected(paper)
        Button { action(paper) } label: {
            Image(systemName: on ? "bookmark.fill" : "bookmark")
                .foregroundStyle(on ? Palette.adaptive(light: 0xB7762A, dark: 0xE0A458) : Palette.abstract)   // amber when collected
        }
        .quietAction(active: on, hovered: hovered)
        .help(on ? "In Collections. Click to remove." : "Add to Collections")
    }
}

/// ? keeps a paper in the list to come back to; ✕ dims it and moves it to the bottom. Click again to undo.
struct TriageButtons: View {
    @Environment(Library.self) private var library
    @Environment(\.rowHovered) private var hovered
    let paper: Paper
    var skipped = false

    var body: some View {
        let later = library.isLater(paper)
        let userDismissed = library.isDismissed(paper)
        let dismissed = userDismissed || skipped
        HStack(spacing: 8) {
            Button { library.toggleLater(paper) } label: {
                Image(systemName: later ? "questionmark.circle.fill" : "questionmark.circle")
                    .foregroundStyle(later ? Palette.adaptive(light: 0x2F6FAE, dark: 0x7FB2E5) : Palette.abstract)
            }
            .quietAction(active: later, hovered: hovered)
            .help(later ? "Remove from Come back later" : "Come back later: keep this paper at the top of the list, even after the issue changes")
            Button {
                if userDismissed || !skipped { library.toggleDismissed(paper) } else { library.restore(paper) }
            } label: {
                Image(systemName: dismissed ? "arrow.uturn.backward.circle" : "xmark.circle")
                    .foregroundStyle(Palette.abstract)
            }
            .quietAction(active: false, hovered: hovered)
            .help(userDismissed ? "Bring back"
                  : skipped ? "Bring back (your field filters had set this paper aside)"
                  : "Dismiss: dim this paper and move it to the bottom")
        }
    }
}

/// Collections: ✕ moves a paper to the dimmed "Removed" pile (it leaves Collections after a week);
/// ↩ keeps it after all.
struct RemoveButton: View {
    @Environment(Library.self) private var library
    @Environment(\.rowHovered) private var hovered
    let paper: Paper

    var body: some View {
        let removing = library.isRemoving(paper)
        Button { library.toggleRemoving(paper) } label: {
            Image(systemName: removing ? "arrow.uturn.backward.circle" : "xmark.circle")
                .foregroundStyle(Palette.abstract)
        }
        .quietAction(active: false, hovered: hovered)
        .help(removing ? "Keep it in Collections"
              : library.isSaved(paper) ? "Remove: dims it at the bottom; after a week it leaves Collections and its PDF goes to the Trash"
              : "Remove: dims it at the bottom; after a week it leaves Collections")
    }
}

struct StatusIcon: View {
    @Environment(Library.self) private var library
    let paper: Paper

    var body: some View {
        switch library.status[paper.id] {
        case .downloading: ProgressView().controlSize(.small)
        case .needsSignIn: Image(systemName: "lock").foregroundStyle(.orange).help("Needs a library sign-in")
        case .failed(let msg): Image(systemName: "exclamationmark.triangle").foregroundStyle(.red).help(msg)
        case nil:
            if library.isSaved(paper) {
                Image(systemName: "checkmark.circle.fill").foregroundStyle(.green).help("In Papers/ as \(paper.suggestedFileName)")
            } else if library.readableFile(for: paper) != nil {
                Image(systemName: "tray.full").foregroundStyle(.secondary).help("Fetched into tmp (deleted after 30 days)")
            }
        }
    }
}

struct Tag: View {
    let text: String
    let color: Color?
    var symbol: String? = nil

    /// A coloured tag (your labels, warnings).
    init(text: String, color: Color) { self.text = text; self.color = color }
    /// A neutral tag (topics, people, open access): colour is kept for journal names.
    init(neutral text: String, symbol: String? = nil) { self.text = text; self.color = nil; self.symbol = symbol }

    var body: some View {
        HStack(spacing: 3) {
            if let symbol { Image(systemName: symbol).font(.system(size: 8, weight: .semibold)) }
            Text(text)
        }
        .font(.caption2.weight(.medium))
        .padding(.horizontal, 6).padding(.vertical, 1.5)
        .background(color.map { $0.opacity(0.15) } ?? Palette.tagFill, in: Capsule())
        .foregroundStyle(color ?? Palette.tagText)
    }
}


/// Toggle buttons at the top of the list: News, Research articles, Reviews (on by default), and Other.
struct TypeFilterBar: View {
    @Environment(Library.self) private var library
    let counts: [ContentType: Int]

    var body: some View {
        HStack(spacing: 8) {
            ForEach(ContentType.main + [.other]) { type in
                Toggle(isOn: Binding(
                    get: { library.settings.listTypes.contains(type) },
                    set: { on in
                        if on { library.settings.listTypes.insert(type) } else { library.settings.listTypes.remove(type) }
                    })) {
                    Label("\(type.title)  \(counts[type, default: 0])", systemImage: type.symbol)
                }
                .toggleStyle(ChipToggleStyle(color: type.color))
            }
            Spacer()
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
    }
}

/// On the Cell page: whether this issue's full download is saved, and a button to get it.
struct CellFullIssueBar: View {
    @Environment(Library.self) private var library

    var body: some View {
        let cell = library.issues[.cell]?.papers ?? []
        let saved = cell.filter { library.fullIssueFile(for: $0) != nil }.count
        HStack(spacing: 8) {
            Image(systemName: saved > 0 ? "tray.full.fill" : "tray").foregroundStyle(.secondary)
            if saved > 0 && saved < cell.count {
                Text("Full issue saved: \(saved) of \(cell.count) items open directly. The rest weren't in Cell's download — it only includes papers your browser could access, so sign in through your institution on cell.com and get it again.")
            } else if saved > 0 {
                Text("Full issue saved: all \(saved) items open directly. Deleted 30 days after download; papers you Download are kept.")
            } else {
                Text("Download the whole issue once and its papers open here directly for 30 days.")
            }
            Spacer()
            if let until = library.fullIssueWatchUntil {
                ProgressView().controlSize(.small)
                Text("Watching Downloads until \(until.formatted(date: .omitted, time: .shortened))")
                Button("Stop") { library.stopFullIssueWatch() }
            } else {
                Button(saved > 0 ? "Get again" : "Get full issue…") { library.getFullIssue() }
            }
        }
        .font(.callout)
        .foregroundStyle(.secondary)
        .padding(.horizontal, 16)
        .padding(.vertical, 6)
    }
}

/// Coloured section heading: icon, title and a count pill.
struct SectionHeader: View {
    let title: String
    let count: Int
    let symbol: String
    let color: Color

    var body: some View {
        HStack(spacing: 6) {
            Image(systemName: symbol).foregroundStyle(color)
            Text(title).font(.headline).foregroundStyle(color)
            Text("\(count)")
                .font(.caption.weight(.semibold).monospacedDigit())
                .padding(.horizontal, 6).padding(.vertical, 1)
                .background(color.opacity(0.18), in: Capsule())
                .foregroundStyle(color)
        }
        .padding(.vertical, 2)
    }
}

extension JournalID {
    /// A colour per source for the list (a plain accent, not the journal's branding).
    var accent: Color {
        switch self {
        // Soft signature colours (lighter in dark mode, deeper in light mode for contrast).
        case .nature: Palette.adaptive(light: 0x3E8A52, dark: 0x8FCB9B)    // green
        case .science: Palette.adaptive(light: 0xB0467A, dark: 0xE893BA)   // raspberry pink
        case .cell: Palette.adaptive(light: 0x2F6FAE, dark: 0x7FB2E5)      // blue
        case .pubmed: Palette.adaptive(light: 0x2B8C86, dark: 0x7FCFC9)    // teal
        case .biorxiv: Palette.adaptive(light: 0xA85A4A, dark: 0xD99A8C)   // rose
        case .medrxiv: Palette.adaptive(light: 0x8A6D1F, dark: 0xD4BC6A)   // ochre
        case .arxiv: Palette.adaptive(light: 0x7A5AA6, dark: 0xB7A0DD)     // plum
        case .manual: Palette.adaptive(light: 0x6B6F7A, dark: 0xB4B9C4)    // slate (added by hand)
        // Added journals: the colour of their publisher's flagship (Nature family green, Science
        // Advances pink, Cell Press blue); other publishers amber.
        default:
            switch site {
            case .nature: JournalID.nature.accent
            case .science: JournalID.science.accent
            case .cellPress: JournalID.cell.accent
            case .other: Palette.adaptive(light: 0xB7762A, dark: 0xE0A458)
            }
        }
    }
}

extension ContentType {
    var color: Color {
        switch self {
        case .research: .blue
        case .review: .purple
        case .news: .red
        case .other: .gray
        }
    }
    var symbol: String {
        switch self {
        case .research: "flask.fill"
        case .review: "books.vertical.fill"
        case .news: "newspaper.fill"
        case .other: "text.bubble.fill"
        }
    }
}


/// Your own few lines about a paper (the "My summary" section of its note), shown above the abstract:
/// a little larger and darker than the abstract, behind a thin rose bar.
struct UserSummaryView: View {
    let text: String
    var lineLimit = 4
    @State private var expanded = false

    static let accent = Palette.adaptive(light: 0xC8456C, dark: 0xF0849F)   // rose, next to the app's reds

    var body: some View {
        HStack(alignment: .top, spacing: 9) {
            RoundedRectangle(cornerRadius: 1.5).fill(Self.accent.opacity(0.8)).frame(width: 3)
            Text(text.replacingOccurrences(of: #"(?m)^\s*[-*+]\s+"#, with: "• ", options: .regularExpression))
                .font(.system(size: 13.5))
                .foregroundStyle(Palette.title.opacity(0.9))
                .lineSpacing(2.5)
                .lineLimit(expanded ? nil : lineLimit)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.vertical, 5)
                .textSelection(.enabled)
                .contentShape(Rectangle())
                .simultaneousGesture(TapGesture().onEnded { expanded.toggle() })
                .help(expanded ? "Show less" : "Your summary, from the paper's note. Click to show all of it.")
            Spacer(minLength: 0)
        }
        .padding(.trailing, 8)
        .background(Self.accent.opacity(0.07), in: RoundedRectangle(cornerRadius: 4))
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: Palette.abstractWidth, alignment: .leading)
        .padding(.vertical, 2)
    }
}


/// " after the title: copies this paper's citation in the style chosen in the Citations menu.
struct CopyCitationButton: View {
    @Environment(Library.self) private var library
    @AppStorage(CitationFormat.defaultKey) private var style = CitationFormat.nature
    let paper: Paper
    var hovered = false
    @State private var copied = false

    var body: some View {
        Button { Task { await copy() } } label: {
            Image(systemName: copied ? "checkmark" : "quote.opening")
                .font(.system(size: 11.5, weight: .semibold))
                .foregroundStyle(copied ? Color.green : Palette.authors)
                .frame(width: 14)
        }
        .buttonStyle(.borderless)
        .linkPointer()
        .quietAction(active: copied, hovered: hovered)
        .help("Copy the citation (\(style.shortTitle); change it in the Citations menu)")
    }

    private func copy() async {
        let record = await library.citationLookingUp(paper)
        style.copyToClipboard([record])
        copied = true
        try? await Task.sleep(for: .seconds(1.5))
        copied = false
    }
}


/// Collections: "DOI" opens the paper online (https://doi.org/<DOI>, or the publisher's page when
/// there's no DOI). Dimmed like the other row actions until the row is hovered.
struct DOIButton: View {
    @Environment(\.rowHovered) private var hovered
    let paper: Paper

    private var url: URL {
        let doi = paper.doi.trimmingCharacters(in: .whitespaces)
        if !doi.isEmpty, let u = URL(string: "https://doi.org/" + (doi.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? doi)) { return u }
        return paper.articleURL
    }

    var body: some View {
        Button { Platform.open(url) } label: {
            Text("DOI")
                .font(.system(size: 10, weight: .bold, design: .rounded))
                .foregroundStyle(Palette.abstract)
                .padding(.horizontal, 4).padding(.vertical, 1)
                .overlay(RoundedRectangle(cornerRadius: 3).strokeBorder(Palette.abstract.opacity(0.7), lineWidth: 1))
                .contentShape(Rectangle())
        }
        .linkPointer()
        .quietAction(active: false, hovered: hovered)
        .help(paper.doi.isEmpty ? "Open the paper on \(paper.journal.publisherSite) (no DOI)" : "Open the paper online: doi.org/\(paper.doi)")
    }
}
