import SwiftUI

/// Menu items for a paper's labels: a tick for each label, then "New Label…". Labelling adds the paper to Collections.
struct LabelMenuItems: View {
    @Environment(Library.self) private var library
    let paper: Paper
    let onNewLabel: () -> Void

    var body: some View {
        ForEach(library.labels, id: \.self) { label in
            Toggle(label, isOn: Binding(
                get: { library.hasLabel(paper, label) },
                set: { library.setLabel(label, on: paper, $0) }))
        }
        if !library.labels.isEmpty { Divider() }
        Button("Type a Label…", action: onNewLabel)
    }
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

    private var typed: String? { Library.cleanLabel(query) }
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
                        row(icon: "plus.circle.fill", iconColor: .green, text: "Add “\(typed)”", bold: true) { add(typed) }
                    }
                    ForEach(shown, id: \.self) { label in
                        let on = paper.map { library.hasLabel($0, label) } ?? false
                        row(icon: on ? "checkmark.circle.fill" : "circle", iconColor: on ? .green : .secondary,
                            text: label, bold: label == exact) {
                            if let paper { library.setLabel(label, on: paper, !on) }
                        }
                        .disabled(paper == nil)
                    }
                    if library.labels.isEmpty && typed == nil {
                        Text("No labels yet. Type one and press Return.")
                            .font(.callout).foregroundStyle(.secondary).padding(10)
                    }
                }
                .padding(6)
            }
            .frame(maxHeight: 240)
            Divider()
            HStack {
                Text(exact != nil ? "Return ticks “\(exact!)”" : typed != nil ? "Return adds “\(typed!)”" : "Click to tick or untick")
                    .font(.caption).foregroundStyle(.secondary).lineLimit(1)
                Spacer()
                Button("Done", action: onDone).keyboardShortcut(.cancelAction)
            }
            .padding(.horizontal, 10).padding(.vertical, 7)
        }
        .frame(width: 290)
        .onAppear { focused = true }
    }

    private func row(icon: String, iconColor: Color, text: String, bold: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 8) {
                Image(systemName: icon).foregroundStyle(iconColor)
                Text(text).fontWeight(bold ? .semibold : .regular).lineLimit(1)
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
        }
        .onChange(of: label) { _, new in name = new ?? "" }
    }
}

extension View {
    func newLabelAlert(isPresented: Binding<Bool>, paper: Paper?) -> some View {
        modifier(NewLabelAlert(isPresented: isPresented, paper: paper))
    }
    func renameLabelAlert(_ label: Binding<String?>) -> some View {
        modifier(RenameLabelAlert(label: label))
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
                    chip("\(label)  \(count(label))", symbol: "tag", color: .green) { selected.remove(label) }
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
                                      count: count, labelMenu: { AnyView(labelMenu($0)) })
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
    }

    @ViewBuilder private func labelMenu(_ label: String) -> some View {
        Button("Rename…") { onRename(label) }
        Button("Show in Finder") { NSWorkspace.shared.open(library.labelFolder(label)) }
        Button("Export as ZIP…") { exporter.exportLabel(label) }
        Divider()
        Button("Delete Label") { selected.remove(label); library.deleteLabel(label) }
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
        let list = library.papers(withLabel: label)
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
    @State private var query = ""
    @FocusState private var focused: Bool

    private var q: String { query.trimmingCharacters(in: .whitespaces) }
    private var labels: [String] { q.isEmpty ? library.labels : library.labels.filter { $0.localizedCaseInsensitiveContains(q) } }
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
                        row("No label", symbol: "tag.slash", n: unlabeledCount, on: noLabel, color: .orange, action: toggleNoLabel)
                            .help("Papers in Collections that don't have a label yet")
                        if !labels.isEmpty { Divider().padding(.vertical, 3) }
                    }
                    ForEach(labels, id: \.self) { label in
                        row(label, symbol: "tag", n: count(label), on: selected.contains(label), color: .green) { toggle(label) }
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
        }
        .frame(width: 270)
        .onAppear { focused = true }
    }

    private func toggle(_ label: String) {
        if selected.contains(label) { selected.remove(label) } else { selected.insert(label); noLabel = false }
    }

    private func toggleNoLabel() {
        noLabel.toggle()
        if noLabel { selected = [] }
    }

    private func row(_ text: String, symbol: String, n: Int, on: Bool, color: Color, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 8) {
                Image(systemName: on ? "checkmark.circle.fill" : "circle").foregroundStyle(on ? color : .secondary)
                Image(systemName: symbol).font(.caption).foregroundStyle(.secondary)
                Text(text).lineLimit(1)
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
        guard let library, let dest = ask(name: label) else { return }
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
        let panel = NSSavePanel()
        panel.allowedContentTypes = [.zip]
        panel.canCreateDirectories = true
        panel.nameFieldStringValue = name + ".zip"
        panel.message = "Export as a ZIP file"
        return panel.runModal() == .OK ? panel.url : nil
    }

    /// `work` returns how many papers were left out for having no saved PDF.
    private func run(reveal dest: URL, _ work: @escaping () async throws -> Int) {
        busy = true
        Task {
            defer { busy = false }
            do {
                let skipped = try await work()
                NSWorkspace.shared.activateFileViewerSelecting([dest])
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
                                let n = library.savedFiles(withLabel: label).count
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
