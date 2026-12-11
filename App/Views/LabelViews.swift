import SwiftUI

/// Menu items for a paper's labels: a tick for each label, then "New Label…". Labelling adds the paper to Collections.
struct LabelMenuItems: View {
    @Environment(Library.self) private var library
    let paper: Paper
    let onNewLabel: () -> Void

    var body: some View {
        LabelMenuLevel(paper: paper, group: nil)
        if !library.labels.isEmpty { Divider() }
        Button("Type a Label…", action: onNewLabel)
    }
}

/// One level of the label menu: a label with labels inside it is a submenu, starting with the group itself.
private struct LabelMenuLevel: View {
    @Environment(Library.self) private var library
    let paper: Paper
    let group: String?

    var body: some View {
        ForEach(library.sublabels(of: group), id: \.self) { label in
            if library.hasSublabels(label) {
                Menu(Library.labelLeaf(label)) {
                    toggle(label, title: "All of \(Library.labelLeaf(label))")
                    Divider()
                    AnyView(LabelMenuLevel(paper: paper, group: label))
                }
            } else {
                toggle(label, title: Library.labelLeaf(label))
            }
        }
    }

    private func toggle(_ label: String, title: String) -> some View {
        Toggle(title, isOn: Binding(
            get: { library.hasLabel(paper, label) },
            set: { library.setLabel(label, on: paper, $0) }))
    }
}

/// A label's name with its groups dimmed: "People:" grey, "Vamsi Mootha" in full.
func labelText(_ label: String) -> Text {
    guard let parent = Library.labelParent(label) else { return Text(label) }
    return Text("\(Text(parent + Library.labelSeparator).foregroundStyle(.secondary))\(Library.labelLeaf(label))")
}

/// Type to label: the list narrows as you type; click a label to tick or untick it. Return ticks the
/// label you typed if it exists (ignoring case), or creates it and ticks it if it doesn't. Stays open so
/// you can add several; Esc or Done closes it. Without a paper it just creates labels.
struct LabelPicker: View {
    @Environment(Library.self) private var library
    let paper: Paper?
    var onDone: () -> Void = {}
    @State private var query = ""
    @FocusState private var focused: Bool

    private var typed: String? { Library.cleanLabelPath(query) }
    private var exact: String? {
        guard let typed else { return nil }
        return library.labels.first { $0.caseInsensitiveCompare(typed) == .orderedSame }
    }
    private var shown: [String] {
        let q = query.trimmingCharacters(in: .whitespaces)
        return q.isEmpty ? library.labels : library.labels.filter { $0.localizedCaseInsensitiveContains(q) }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 6) {
                Image(systemName: "tag").foregroundStyle(.green)
                TextField(paper == nil ? "New label name" : "Type a label…", text: $query)
                    .textFieldStyle(.plain)
                    .font(.system(size: 13))
                    .focused($focused)
                    .onSubmit(submit)
            }
            .padding(.horizontal, 10).padding(.vertical, 8)
            .background(Color.secondary.opacity(0.08), in: RoundedRectangle(cornerRadius: 7))
            .padding(10)
            Divider()
            ScrollView {
                VStack(alignment: .leading, spacing: 1) {
                    if let typed, exact == nil {
                        row(icon: "plus.circle.fill", iconColor: .green, text: Text("Add “\(typed)”"), bold: true) { add(typed) }
                    }
                    ForEach(shown, id: \.self) { label in
                        let on = paper.map { library.hasLabel($0, label) } ?? false
                        row(icon: on ? "checkmark.circle.fill" : "circle", iconColor: on ? .green : .secondary,
                            text: labelText(label), bold: label == exact) {
                            if let paper { library.setLabel(label, on: paper, !on) }
                        }
                        .disabled(paper == nil)
                    }
                    if library.labels.isEmpty && typed == nil {
                        Text("No labels yet. Type one and press Return. Use : for groups, like People:Vamsi Mootha.")
                            .font(.callout).foregroundStyle(.secondary).padding(10)
                    }
                }
                .padding(6)
            }
            .frame(maxHeight: 240)
            Divider()
            HStack {
                Text(exact != nil ? "Return ticks “\(exact!)”" : typed != nil ? "Return adds “\(typed!)”" : "Click to tick. Type Group:Label to group.")
                    .font(.caption).foregroundStyle(.secondary).lineLimit(1)
                Spacer()
                Button("Done", action: onDone).keyboardShortcut(.cancelAction)
            }
            .padding(.horizontal, 10).padding(.vertical, 7)
        }
        .frame(width: 290)
        .onAppear { focused = true }
    }

    private func row(icon: String, iconColor: Color, text: Text, bold: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 8) {
                Image(systemName: icon).foregroundStyle(iconColor)
                text.fontWeight(bold ? .semibold : .regular).lineLimit(1)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 8).padding(.vertical, 5)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private func submit() {
        guard let typed else { return }
        if let exact {
            if let paper { library.setLabel(exact, on: paper, true) }
        } else {
            add(typed)
            return
        }
        query = ""
        focused = true
    }

    private func add(_ name: String) {
        if let label = library.createLabel(name), let paper { library.setLabel(label, on: paper, true) }
        query = ""
        focused = true
    }
}

/// The label picker in a small sheet (from context menus and the reader's Saved menu).
struct NewLabelAlert: ViewModifier {
    @Binding var isPresented: Bool
    var paper: Paper?

    func body(content: Content) -> some View {
        content.sheet(isPresented: $isPresented) {
            LabelPicker(paper: paper) { isPresented = false }
        }
    }
}

/// Renames a label.
struct RenameLabelAlert: ViewModifier {
    @Environment(Library.self) private var library
    @Binding var label: String?
    @State private var name = ""

    func body(content: Content) -> some View {
        content.alert("Rename label", isPresented: Binding(get: { label != nil }, set: { if !$0 { label = nil } })) {
            TextField("Label name", text: $name)
            Button("Rename") {
                if let label { library.renameLabel(label, to: name) }
                label = nil
            }
            Button("Cancel", role: .cancel) { label = nil }
        } message: {
            Text("Use : to put it in a group, like People:Vamsi Mootha. Remove the group part to take it out. Labels inside it move with it; a name that already exists merges the two.")
        }
        .onChange(of: label) { _, new in name = new ?? "" }
    }
}

/// Puts labels into a group: with “ETC”, OxPhos:Complex-I becomes ETC:OxPhos:Complex-I.
struct GroupLabelsAlert: ViewModifier {
    @Environment(Library.self) private var library
    @Binding var labels: [String]?
    @State private var name = ""

    private var example: String {
        guard let first = labels?.first else { return "" }
        let more = (labels?.count ?? 0) > 1 ? ", and the others likewise" : ""
        return "With the group ETC, \(first) becomes ETC:\(first)\(more)."
    }

    func body(content: Content) -> some View {
        content.alert("Put in a group", isPresented: Binding(get: { labels != nil }, set: { if !$0 { labels = nil } })) {
            TextField("Group name, like ETC", text: $name)
            Button("Group") {
                if let labels { library.groupLabels(labels, under: name) }
                labels = nil
            }
            .disabled(Library.cleanLabelPath(name) == nil)
            Button("Cancel", role: .cancel) { labels = nil }
        } message: {
            Text("\(example) Use an existing group's name to add to it. Labels inside them move too.")
        }
        .onChange(of: labels) { _, _ in name = "" }
    }
}

/// Confirms deleting labels, saying how many labels inside them go too.
struct DeleteLabelsDialog: ViewModifier {
    @Environment(Library.self) private var library
    @Binding var labels: [String]?
    var onDelete: ([String]) -> Void = { _ in }

    private var inside: Int {
        guard let labels else { return 0 }
        let chosen = Set(labels)
        return Set(labels.flatMap { library.allSublabels(of: $0) }).subtracting(chosen).count
    }

    func body(content: Content) -> some View {
        content.confirmationDialog(title, isPresented: Binding(get: { labels != nil }, set: { if !$0 { labels = nil } }),
                                   titleVisibility: .visible) {
            Button("Delete", role: .destructive) {
                if let labels {
                    for l in labels where library.labels.contains(l) { library.deleteLabel(l) }
                    onDelete(labels)
                }
                labels = nil
            }
            Button("Cancel", role: .cancel) { labels = nil }
        } message: {
            Text((inside > 0 ? "The \(inside) label\(inside == 1 ? "" : "s") inside go\(inside == 1 ? "es" : "") too. " : "")
                 + "Papers stay in Collections and PDFs stay in Papers; only the labels and their alias folders go.")
        }
    }

    private var title: String {
        guard let labels else { return "" }
        return labels.count == 1 ? "Delete the label “\(labels[0])”?" : "Delete \(labels.count) labels?"
    }
}

/// Adds a label, or a label inside a group (prefilled with “Group:”).
struct NewLabelNameAlert: ViewModifier {
    @Environment(Library.self) private var library
    @Binding var prefill: String?
    @State private var name = ""

    func body(content: Content) -> some View {
        content.alert("New label", isPresented: Binding(get: { prefill != nil }, set: { if !$0 { prefill = nil } })) {
            TextField("Label name", text: $name)
            Button("Add") { library.createLabel(name); prefill = nil }
                .disabled(Library.cleanLabelPath(name) == nil)
            Button("Cancel", role: .cancel) { prefill = nil }
        } message: {
            Text("Use : for groups, like People:Vamsi Mootha.")
        }
        .onChange(of: prefill) { _, new in name = new ?? "" }
    }
}

extension View {
    func newLabelAlert(isPresented: Binding<Bool>, paper: Paper?) -> some View {
        modifier(NewLabelAlert(isPresented: isPresented, paper: paper))
    }
    func renameLabelAlert(_ label: Binding<String?>) -> some View {
        modifier(RenameLabelAlert(label: label))
    }
    func groupLabelsAlert(_ labels: Binding<[String]?>) -> some View {
        modifier(GroupLabelsAlert(labels: labels))
    }
    func deleteLabelsDialog(_ labels: Binding<[String]?>, onDelete: @escaping ([String]) -> Void = { _ in }) -> some View {
        modifier(DeleteLabelsDialog(labels: labels, onDelete: onDelete))
    }
    func newLabelNameAlert(_ prefill: Binding<String?>) -> some View {
        modifier(NewLabelNameAlert(prefill: prefill))
    }
}

/// Under Collections: the Saved toggle, then only the filters you've added (each a chip with ✕), and
/// "+ Filter" to add one: a label, or "No label" for papers that still need labelling. Right-click a
/// label chip (or a label in the + Filter list) to rename it, show its folder, export or delete it.
struct LabelFilterBar: View {
    @Environment(Library.self) private var library
    @Binding var selected: Set<String>
    @Binding var savedOnly: Bool
    @Binding var matchAll: Bool
    @Binding var noLabel: Bool
    /// The papers in the list right now (all filters applied), for "Export this list".
    let current: [Paper]
    let onRename: (String) -> Void
    @State private var exporter = Exporter()
    @State private var showPicker = false
    @State private var showManager = false
    @State private var grouping: [String]?
    @State private var deleting: [String]?

    /// ZIP name for the current list, from the filters ("Heme + Mitochondria", "Saved").
    private var currentName: String {
        if noLabel { return "No label" }
        let chosen = library.labels.filter { selected.contains($0) }
        if !chosen.isEmpty { return chosen.joined(separator: matchAll ? " + " : " or ") }
        return savedOnly ? "Saved papers" : "Collections"
    }

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                Toggle(isOn: $savedOnly) {
                    Label("Saved  \(library.allSavedPapers.count)", systemImage: "checkmark.circle.fill")
                }
                .toggleStyle(ChipToggleStyle(color: .green))
                .help("Show only papers with a PDF in your Papers folder")
                Divider().frame(height: 16)
                if noLabel {
                    chip("No label  \(unlabeledCount)", symbol: "tag.slash", color: .orange) { noLabel = false }
                        .help("Papers without any label. Click ✕ to stop filtering.")
                }
                ForEach(library.labels.filter { selected.contains($0) }, id: \.self) { label in
                    chip("\(label)  \(count(label))", symbol: library.hasSublabels(label) ? "folder" : "tag", color: .green) { selected.remove(label) }
                        .contextMenu { labelMenu(label) }
                }
                if selected.count >= 2 {
                    Picker("Match", selection: $matchAll) {
                        Text("Any").tag(false)
                        Text("All").tag(true)
                    }
                    .pickerStyle(.segmented)
                    .labelsHidden()
                    .fixedSize()
                    .help("Any: papers with at least one of the chosen labels. All: only papers with every chosen label.")
                }
                Button { showPicker.toggle() } label: {
                    Label("Filter", systemImage: "plus")
                        .font(.callout)
                        .padding(.horizontal, 9).padding(.vertical, 4)
                        .overlay(Capsule().strokeBorder(Color.secondary.opacity(0.4), style: StrokeStyle(lineWidth: 1, dash: [3, 2])))
                        .contentShape(Capsule())
                }
                .buttonStyle(.plain)
                .foregroundStyle(.secondary)
                .help("Filter by a label, or show papers with no label")
                .popover(isPresented: $showPicker, arrowEdge: .bottom) {
                    LabelFilterPicker(selected: $selected, noLabel: $noLabel, unlabeledCount: unlabeledCount,
                                      count: count, labelMenu: { AnyView(labelMenu($0)) },
                                      onManage: openManager)
                }
                if !selected.isEmpty || savedOnly || noLabel {
                    Button("Clear") { selected = []; savedOnly = false; noLabel = false }.buttonStyle(.borderless)
                }
                Spacer(minLength: 16)
                ExportMenu(exporter: exporter, current: current, currentName: currentName)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 6)
        }
        .onAppear { exporter.library = library }
        .sheet(isPresented: $showManager) { LabelManager { showManager = false } }
        .groupLabelsAlert($grouping)
        .deleteLabelsDialog($deleting) { gone in
            selected = selected.filter { s in !gone.contains { Library.isLabel(s, inside: $0) } }
        }
    }

    private func openManager() {
        showPicker = false
        DispatchQueue.main.async { showManager = true }   // after the popover has gone
    }

    @ViewBuilder private func labelMenu(_ label: String) -> some View {
        Button("Rename or Move…") { onRename(label) }
        Button("Put in a Group…") { showPicker = false; grouping = [label] }
        if library.hasSublabels(label) {
            Button("Ungroup") { library.ungroupLabel(label) }
        }
        #if os(macOS)
        Button("Show in Finder") { Platform.open(library.labelFolder(label)) }
        #endif
        Button("Export as ZIP…") { exporter.exportLabel(label) }
        Button("Manage Labels…", action: openManager)
        Divider()
        Button(library.hasSublabels(label) ? "Delete Group…" : "Delete Label…") { showPicker = false; deleting = [label] }
    }

    /// An active filter: tinted capsule with a ✕ that removes it.
    private func chip(_ text: String, symbol: String, color: Color, remove: @escaping () -> Void) -> some View {
        HStack(spacing: 5) {
            Image(systemName: symbol).font(.caption)
            Text(text).font(.callout.weight(.semibold))
            Button(action: remove) { Image(systemName: "xmark").font(.caption2.weight(.bold)) }
                .buttonStyle(.plain)
                .help("Remove this filter")
        }
        .foregroundStyle(color)
        .padding(.leading, 9).padding(.trailing, 8).padding(.vertical, 4)
        .background(Capsule().fill(color.opacity(0.15)))
        .overlay(Capsule().strokeBorder(color, lineWidth: 1.5))
    }

    private var base: [Paper] { savedOnly ? library.allSavedPapers : library.allCollected }
    private var unlabeledCount: Int { base.filter { library.labels(of: $0).isEmpty }.count }

    private func count(_ label: String) -> Int {
        let list = library.papers(inLabel: label)
        return savedOnly ? list.filter { library.isSaved($0) }.count : list.count
    }
}

/// "+ Filter": type to find a label; click to add or remove it as a filter. "No label" shows papers that
/// still need labelling (it replaces any label filters, and vice versa). Return picks the only match.
private struct LabelFilterPicker: View {
    @Environment(Library.self) private var library
    @Binding var selected: Set<String>
    @Binding var noLabel: Bool
    let unlabeledCount: Int
    let count: (String) -> Int
    let labelMenu: (String) -> AnyView
    let onManage: () -> Void
    @State private var query = ""
    @FocusState private var focused: Bool
    /// Open groups, kept between visits (one per line).
    @AppStorage("labelFilterExpanded") private var expandedStore = ""

    private var q: String { query.trimmingCharacters(in: .whitespaces) }
    private var expanded: Set<String> { Set(expandedStore.split(separator: "\n").map(String.init)) }
    /// Searching shows every match by its full name; otherwise a tree where closed groups hide what's inside.
    private var labels: [String] {
        if !q.isEmpty { return library.labels.filter { $0.localizedCaseInsensitiveContains(q) } }
        let open = expanded
        return library.labels.filter { Library.labelAncestors($0).allSatisfy(open.contains) }
    }
    private var groups: [String] { library.labels.filter { library.hasSublabels($0) } }

    private func setExpanded(_ set: Set<String>) {
        expandedStore = set.filter { library.labels.contains($0) }.sorted().joined(separator: "\n")
    }

    /// Opens or closes a group. With Option, its groups inside open or close too (as in Finder).
    private func toggleOpen(_ group: String) {
        var set = expanded
        let all = [group] + library.allSublabels(of: group).filter { library.hasSublabels($0) }
        #if os(macOS)
        let deep = NSEvent.modifierFlags.contains(.option)
        #else
        let deep = false
        #endif
        if set.contains(group) { set.subtract(deep ? all : [group]) } else { set.formUnion(deep ? all : [group]) }
        setExpanded(set)
    }

    /// A closed group with a chosen filter inside it (so the choice isn't hidden).
    private func hidesChosen(_ group: String) -> Bool {
        !expanded.contains(group) && selected.contains { $0.hasPrefix(group + Library.labelSeparator) }
    }
    private var showsNoLabel: Bool { q.isEmpty || "no label".localizedCaseInsensitiveContains(q) || "unlabeled".localizedCaseInsensitiveContains(q) }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 6) {
                Image(systemName: "line.3.horizontal.decrease").foregroundStyle(.secondary)
                TextField("Find a label…", text: $query)
                    .textFieldStyle(.plain)
                    .focused($focused)
                    .onSubmit {
                        let options = (showsNoLabel ? 1 : 0) + labels.count
                        if options == 1 { if let only = labels.first { toggle(only) } else { toggleNoLabel() } }
                    }
            }
            .padding(.horizontal, 10).padding(.vertical, 8)
            .background(Color.secondary.opacity(0.08), in: RoundedRectangle(cornerRadius: 7))
            .padding(10)
            Divider()
            ScrollView {
                VStack(alignment: .leading, spacing: 1) {
                    if showsNoLabel {
                        row(Text("No label"), symbol: "tag.slash", n: unlabeledCount, on: noLabel, color: .orange, action: toggleNoLabel)
                            .help("Papers in Collections that don't have a label yet")
                        if !labels.isEmpty { Divider().padding(.vertical, 3) }
                    }
                    // A tree (groups first, the labels inside indented); while searching, full names.
                    ForEach(labels, id: \.self) { label in
                        let group = library.hasSublabels(label)
                        row(q.isEmpty ? Text(Library.labelLeaf(label)) : labelText(label),
                            symbol: group ? (expanded.contains(label) && q.isEmpty ? "folder.fill" : "folder") : "tag", n: count(label),
                            on: selected.contains(label), color: .green,
                            indent: q.isEmpty ? Library.labelDepth(label) : 0,
                            disclosure: q.isEmpty ? (group ? expanded.contains(label) : false) : nil,
                            isGroup: group, marked: q.isEmpty && group && hidesChosen(label),
                            onDisclose: { toggleOpen(label) }) { toggle(label) }
                            .contextMenu { labelMenu(label) }
                    }
                    if library.labels.isEmpty {
                        Text("No labels yet. Use + Label on a paper to add one.")
                            .font(.callout).foregroundStyle(.secondary).padding(10)
                    } else if labels.isEmpty && !showsNoLabel {
                        Text("No label matches “\(q)”.").font(.callout).foregroundStyle(.secondary).padding(10)
                    }
                }
                .padding(6)
            }
            .frame(maxHeight: 280)
            Divider()
            HStack {
                Text("Groups show everything inside them").font(.caption).foregroundStyle(.secondary).lineLimit(1)
                Spacer()
                if !groups.isEmpty && q.isEmpty {
                    let allOpen = groups.allSatisfy(expanded.contains)
                    Button(allOpen ? "Collapse All" : "Expand All") { setExpanded(allOpen ? [] : Set(groups)) }
                        .buttonStyle(.borderless).font(.caption)
                }
                Button("Manage…", action: onManage).buttonStyle(.borderless)
            }
            .padding(.horizontal, 10).padding(.vertical, 7)
        }
        .frame(width: 290)
        .onAppear {
            #if os(macOS)
            focused = true   // on iPad the keyboard would squeeze the popover
            #endif
        }
    }

    private func toggle(_ label: String) {
        if selected.contains(label) { selected.remove(label) } else { selected.insert(label); noLabel = false }
    }

    private func toggleNoLabel() {
        noLabel.toggle()
        if noLabel { selected = [] }
    }

    /// `disclosure`: nil = no triangle column (search, No label); otherwise whether the group is open.
    /// `marked`: a dot for a closed group that has a chosen filter inside.
    private func row(_ text: Text, symbol: String, n: Int, on: Bool, color: Color, indent: Int = 0,
                     disclosure: Bool? = nil, isGroup: Bool = false, marked: Bool = false,
                     onDisclose: @escaping () -> Void = {}, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 8) {
                Image(systemName: on ? "checkmark.circle.fill" : "circle").foregroundStyle(on ? color : .secondary)
                if indent > 0 { Spacer().frame(width: CGFloat(indent) * 14) }
                if let open = disclosure {
                    // Disclosure triangle for groups; the same space for labels so names line up.
                    if isGroup {
                        Button(action: onDisclose) {
                            Image(systemName: "chevron.right")
                                .font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                                .rotationEffect(.degrees(open ? 90 : 0))
                                .frame(width: 14, height: 14).contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .help(open ? "Collapse (Option-click: everything inside too)" : "Expand (Option-click: everything inside too)")
                    } else {
                        Spacer().frame(width: 14)
                    }
                }
                Image(systemName: symbol).font(.caption).foregroundStyle(.secondary)
                text.lineLimit(1)
                if marked {
                    Circle().fill(color).frame(width: 6, height: 6)
                        .help("A label inside this group is chosen as a filter")
                }
                Spacer(minLength: 8)
                Text("\(n)").monospacedDigit().foregroundStyle(.secondary)
            }
            .padding(.horizontal, 8).padding(.vertical, 5)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

/// Runs exports: asks where to save, then builds the ZIP and shows it in Finder.
@Observable @MainActor
final class Exporter {
    var busy = false
    var error: String?
    /// Shown after an export that left some papers out (no saved PDF).
    var note: String?
    var askingStyle = false

    weak var library: Library?

    func exportLabel(_ label: String) {
        guard let library, let dest = ask(name: Library.labelParts(label).joined(separator: " - ")) else { return }
        run(reveal: dest) { try await library.exportLabel(label, to: dest) }
    }

    func exportPapers(_ papers: [Paper], name: String) {
        guard let library, let dest = ask(name: name) else { return }
        run(reveal: dest) { try await library.exportPapers(papers, name: name, to: dest) }
    }

    func exportEverything(_ style: ExportStyle) {
        guard let library, let dest = ask(name: "Weekly Papers saved") else { return }
        run(reveal: dest) { try await library.exportEverything(style: style, to: dest); return 0 }
    }

    private func ask(name: String) -> URL? {
        #if os(iOS)
        // iPad: made in a temporary place, then saved wherever you pick in the Files sheet.
        return FileManager.default.temporaryDirectory.appendingPathComponent(name + ".zip")
        #else
        let panel = NSSavePanel()
        panel.allowedContentTypes = [.zip]
        panel.canCreateDirectories = true
        panel.nameFieldStringValue = name + ".zip"
        panel.message = "Export as a ZIP file"
        return panel.runModal() == .OK ? panel.url : nil
        #endif
    }

    /// `work` returns how many papers were left out for having no saved PDF.
    private func run(reveal dest: URL, _ work: @escaping () async throws -> Int) {
        busy = true
        Task {
            defer { busy = false }
            do {
                let skipped = try await work()
                #if os(iOS)
                await Platform.export(dest)
                #else
                Platform.reveal([dest])
                #endif
                if skipped > 0 {
                    note = "\(skipped) paper\(skipped == 1 ? " was" : "s were") left out because \(skipped == 1 ? "it has" : "they have") no saved PDF. Save \(skipped == 1 ? "it" : "them") first to include \(skipped == 1 ? "it" : "them")."
                }
            } catch {
                self.error = error.localizedDescription
            }
        }
    }
}

/// "Export ZIP" in the Collections bar: this filtered list, everything (asks real PDFs or symlinks),
/// or one label. Only saved PDFs can go in a ZIP.
struct ExportMenu: View {
    @Environment(Library.self) private var library
    let exporter: Exporter
    var current: [Paper] = []
    var currentName = "Collections"

    var body: some View {
        Group {
            if exporter.busy {
                ProgressView().controlSize(.small)
                Text("Exporting…").foregroundStyle(.secondary)
            } else {
                Menu {
                    let savedHere = current.filter { library.isSaved($0) }.count
                    Button(savedHere == 0 ? "This list (no saved PDFs)" : "This list: \(savedHere) PDF\(savedHere == 1 ? "" : "s")…") {
                        exporter.exportPapers(current, name: currentName)
                    }
                    .disabled(savedHere == 0)
                    Button("Everything…") { exporter.askingStyle = true }
                        .disabled(library.allSavedPapers.isEmpty)
                    if !library.labels.isEmpty {
                        Section("One label (real PDFs)") {
                            ForEach(library.labels, id: \.self) { label in
                                let n = library.savedFiles(inLabel: label).count
                                Button(n == 0 ? "\(label) (no saved PDFs)" : "\(label): \(n) PDF\(n == 1 ? "" : "s")…") {
                                    exporter.exportLabel(label)
                                }
                                .disabled(n == 0)
                            }
                        }
                    }
                } label: {
                    Label("Export ZIP", systemImage: "square.and.arrow.up")
                }
                .menuStyle(.borderlessButton)
                .fixedSize()
            }
        }
        .onAppear { exporter.library = library }
        .confirmationDialog("Export everything", isPresented: Binding(get: { exporter.askingStyle }, set: { exporter.askingStyle = $0 })) {
            Button("Real PDFs in each label") { exporter.exportEverything(.copies) }
            Button("Symlinks in each label") { exporter.exportEverything(.symlinks) }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("The ZIP has a Papers folder with every PDF and a Collections folder with one folder per label.\n\nReal PDFs: each label folder holds its own copies. Bigger, but opens anywhere, including Windows.\n\nSymlinks: each label folder holds relative links into Papers. Small; works on a Mac or Linux once unzipped, not on Windows or in cloud drives.")
        }
        .alert("Export finished", isPresented: Binding(get: { exporter.note != nil }, set: { if !$0 { exporter.note = nil } })) {
            Button("OK") {}
        } message: {
            Text(exporter.note ?? "")
        }
        .alert("Export failed", isPresented: Binding(get: { exporter.error != nil }, set: { if !$0 { exporter.error = nil } })) {
            Button("OK") {}
        } message: {
            Text(exporter.error ?? "")
        }
    }
}

/// Manage Labels: every label as a tree. Tick labels, then put them in a group (OxPhos:Complex-I and
/// OxPhos:Complex-V into ETC make ETC:OxPhos:…), ungroup, rename or move one, add or delete labels.
struct LabelManager: View {
    @Environment(Library.self) private var library
    var onDone: () -> Void
    @State private var chosen: Set<String> = []
    @State private var query = ""
    @State private var renaming: String?
    @State private var grouping: [String]?
    @State private var deleting: [String]?
    @State private var adding: String?
    /// Open groups, kept between visits (one per line).
    @AppStorage("labelManagerExpanded") private var expandedStore = ""

    private var q: String { query.trimmingCharacters(in: .whitespaces) }
    private var expanded: Set<String> { Set(expandedStore.split(separator: "\n").map(String.init)) }
    /// Searching shows every match by its full name; otherwise a tree where closed groups hide what's inside.
    private var shown: [String] {
        if !q.isEmpty { return library.labels.filter { $0.localizedCaseInsensitiveContains(q) } }
        let open = expanded
        return library.labels.filter { Library.labelAncestors($0).allSatisfy(open.contains) }
    }
    private var groups: [String] { library.labels.filter { library.hasSublabels($0) } }

    private func setExpanded(_ set: Set<String>) {
        expandedStore = set.filter { library.labels.contains($0) }.sorted().joined(separator: "\n")
    }

    /// Opens or closes a group. With Option, its groups inside open or close too (as in Finder).
    private func toggle(_ group: String) {
        var set = expanded
        let all = [group] + library.allSublabels(of: group).filter { library.hasSublabels($0) }
        #if os(macOS)
        let deep = NSEvent.modifierFlags.contains(.option)
        #else
        let deep = false
        #endif
        if set.contains(group) { set.subtract(deep ? all : [group]) } else { set.formUnion(deep ? all : [group]) }
        setExpanded(set)
    }
    private var chosenInOrder: [String] { library.labels.filter(chosen.contains) }
    private var single: String? { chosen.count == 1 ? chosen.first : nil }

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text("Labels").font(.headline)
                Spacer()
                Text("Type Group:Label to group, like People:Vamsi Mootha")
                    .font(.caption).foregroundStyle(.secondary).lineLimit(1)
                if !groups.isEmpty && q.isEmpty {
                    let allOpen = groups.allSatisfy(expanded.contains)
                    Button(allOpen ? "Collapse All" : "Expand All") { setExpanded(allOpen ? [] : Set(groups)) }
                        .buttonStyle(.borderless).font(.caption)
                }
            }
            .padding([.horizontal, .top], 14).padding(.bottom, 8)
            HStack(spacing: 6) {
                Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
                TextField("Find a label", text: $query).textFieldStyle(.plain)
            }
            .padding(.horizontal, 10).padding(.vertical, 7)
            .background(Color.secondary.opacity(0.08), in: RoundedRectangle(cornerRadius: 7))
            .padding(.horizontal, 14).padding(.bottom, 8)
            Divider()
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 1) {
                    ForEach(shown, id: \.self, content: row)
                    if library.labels.isEmpty {
                        Text("No labels yet. Click New Label to add one.")
                            .font(.callout).foregroundStyle(.secondary).padding(10)
                    }
                }
                .padding(6)
            }
            Divider()
            HStack(spacing: 10) {
                Button("New Label…") { adding = single.map { $0 + Library.labelSeparator } ?? "" }
                    .help("Add a label. With one label ticked, the new one goes inside it.")
                Button("Group…") { grouping = chosenInOrder }
                    .disabled(chosen.isEmpty)
                    .help("Put the ticked labels in a group")
                Button("Ungroup") { if let single { library.ungroupLabel(single); chosen = [] } }
                    .disabled(single.map { !library.hasSublabels($0) } ?? true)
                    .help("Move the labels inside the ticked group up one level")
                Button("Rename…") { renaming = single }
                    .disabled(single == nil)
                    .help("Rename the ticked label, or move it by changing its group part")
                Button("Delete…", role: .destructive) { deleting = chosenInOrder }
                    .disabled(chosen.isEmpty)
                Spacer()
                Button("Done", action: onDone).keyboardShortcut(.defaultAction)
            }
            .buttonStyle(.borderless)
            .padding(12)
        }
        #if os(macOS)
        .frame(width: 520, height: 500)
        #else
        .frame(minWidth: 520, minHeight: 500)
        #endif
        .renameLabelAlert($renaming)
        .groupLabelsAlert($grouping)
        .deleteLabelsDialog($deleting)
        .newLabelNameAlert($adding)
        .onChange(of: library.labels) { old, now in
            chosen.formIntersection(now)
            // Show where new or moved labels went: open the groups above them.
            let added = Set(now).subtracting(old)
            if !added.isEmpty { setExpanded(expanded.union(added.flatMap(Library.labelAncestors))) }
            else { setExpanded(expanded) }   // forget groups that are gone
        }
        .onChange(of: renaming) { _, new in if new == nil { chosen = [] } }
        .onChange(of: grouping) { _, new in if new == nil { chosen = [] } }
    }

    private func row(_ label: String) -> some View {
        let on = chosen.contains(label)
        let group = library.hasSublabels(label)
        let direct = library.papers(withLabel: label).count, all = library.papers(inLabel: label).count
        return Button {
            if on { chosen.remove(label) } else { chosen.insert(label) }
        } label: {
            HStack(spacing: 8) {
                Image(systemName: on ? "checkmark.circle.fill" : "circle").foregroundStyle(on ? .green : .secondary)
                if q.isEmpty {
                    if Library.labelDepth(label) > 0 { Spacer().frame(width: CGFloat(Library.labelDepth(label)) * 16) }
                    // Disclosure triangle for groups; the same space for labels so names line up.
                    if group {
                        Button { toggle(label) } label: {
                            Image(systemName: "chevron.right")
                                .font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                                .rotationEffect(.degrees(expanded.contains(label) ? 90 : 0))
                                .frame(width: 14, height: 14).contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .help(expanded.contains(label) ? "Collapse (Option-click: everything inside too)" : "Expand (Option-click: everything inside too)")
                    } else {
                        Spacer().frame(width: 14)
                    }
                }
                Image(systemName: group ? (expanded.contains(label) && q.isEmpty ? "folder.fill" : "folder") : "tag")
                    .font(.caption).foregroundStyle(.secondary)
                (q.isEmpty ? Text(Library.labelLeaf(label)) : labelText(label))
                    .fontWeight(group ? .semibold : .regular).lineLimit(1)
                Spacer(minLength: 8)
                Text(!group || direct == all ? "\(all)" : direct == 0 ? "\(all) in all" : "\(direct) · \(all) in all")
                    .monospacedDigit().foregroundStyle(.secondary)
            }
            .padding(.horizontal, 8).padding(.vertical, 5)
            .background(on ? Color.green.opacity(0.1) : .clear, in: RoundedRectangle(cornerRadius: 5))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .contextMenu {
            Button("Rename or Move…") { renaming = label }
            Button("Put in a Group…") { grouping = on ? chosenInOrder : [label] }
            Button("New Label Inside…") { adding = label + Library.labelSeparator }
            if group { Button("Ungroup") { library.ungroupLabel(label) } }
            #if os(macOS)
            Button("Show in Finder") { Platform.open(library.labelFolder(label)) }
            #endif
            Divider()
            Button("Delete…", role: .destructive) { deleting = on ? chosenInOrder : [label] }
        }
    }
}
