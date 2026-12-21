import SwiftUI
import PDFKit

/// Find in the open PDF: every match is tinted, the current one stronger, and the PDF scrolls to it.
/// Matching ignores case and accents, and a phrase can run across a line break.
@Observable @MainActor
final class PDFFind {
    var query = "" { didSet { if query != oldValue { scheduleSearch() } } }
    private(set) var matches: [PDFSelection] = []
    /// Index of the current match in `matches` (nil when there are none).
    private(set) var current: Int?
    /// True between typing and the search finishing (so the bar doesn't flash "No matches").
    private(set) var searching = false

    @ObservationIgnored weak var view: PDFView?
    @ObservationIgnored private var task: Task<Void, Never>?

    private static let allColor = PlatformColor.systemYellow.withAlphaComponent(0.45)
    private static let currentColor = PlatformColor.systemOrange.withAlphaComponent(0.75)

    var status: String {
        if query.trimmingCharacters(in: .whitespaces).isEmpty || searching { return "" }
        guard let current else { return "No matches" }
        return "\(current + 1) of \(matches.count)"
    }

    private func scheduleSearch() {
        task?.cancel()
        searching = true
        task = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(200))
            guard !Task.isCancelled else { return }
            self?.search()
        }
    }

    /// Points Find at another pane: the old pane's tints go, the new one is searched.
    func moveTo(_ newView: PDFView?) {
        guard newView !== view else { if !query.isEmpty { search() }; return }
        view?.highlightedSelections = nil
        view = newView
        search()
    }

    /// Runs the search now (also when the PDF changes underneath, e.g. after a reload).
    func search() {
        searching = false
        let text = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let doc = view?.document, !text.isEmpty else { show([], select: nil); return }
        let found = doc.findString(text, withOptions: [.caseInsensitive, .diacriticInsensitive])
        // Start at the first match on or after the page being read, like Preview.
        var first: Int? = found.isEmpty ? nil : 0
        if let page = view?.currentPage, let pageIndex = view?.document?.index(for: page),
           let i = found.firstIndex(where: { sel in sel.pages.first.map { doc.index(for: $0) >= pageIndex } ?? false }) {
            first = i
        }
        show(found, select: first)
    }

    func next() { step(1) }
    func previous() { step(-1) }

    private func step(_ by: Int) {
        if searching { search() }   // Return pressed before the pause: search first
        guard !matches.isEmpty else { return }
        let i = ((current ?? -by) + by + matches.count) % matches.count
        show(matches, select: i)
    }

    private func show(_ found: [PDFSelection], select: Int?) {
        matches = found
        current = select
        for (i, s) in found.enumerated() { s.color = i == select ? Self.currentColor : Self.allColor }
        // PDFKit only redraws when the list itself changes, not the colours, so clear it first.
        view?.highlightedSelections = nil
        view?.highlightedSelections = found.isEmpty ? nil : found
        if let select { reveal(found[select]) }
    }

    private func reveal(_ sel: PDFSelection) {
        guard let view, let page = sel.pages.first else { return }
        // Some room around the match, so it isn't flush with the edge of the pane.
        view.go(to: sel.bounds(for: page).insetBy(dx: -60, dy: -120), on: page)
    }

    /// Clears the tints (when the bar closes).
    func clear() {
        task?.cancel()
        searching = false
        matches = []
        current = nil
        view?.highlightedSelections = nil
    }
}

/// The bar above the PDF: search field, match count, previous / next, Done.
struct PDFFindBar: View {
    @Bindable var find: PDFFind
    let close: () -> Void
    @FocusState private var focused: Bool

    var body: some View {
        HStack(spacing: 8) {
            HStack(spacing: 6) {
                Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
                TextField("Find in PDF", text: $find.query)
                    .textFieldStyle(.plain)
                    .focused($focused)
                    .autocorrectionDisabled()
                    #if os(iOS)
                    .textInputAutocapitalization(.never)
                    .submitLabel(.search)
                    #endif
                    .onSubmit { find.next(); focused = true }
                    .onKeyPress(.escape) { close(); return .handled }
                if !find.query.isEmpty {
                    Button { find.query = "" } label: { Image(systemName: "xmark.circle.fill") }
                        .buttonStyle(.plain)
                        .foregroundStyle(.secondary)
                        .help("Clear")
                }
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 5)
            .background(RoundedRectangle(cornerRadius: 7).fill(Color(platformColor: .cardBackground)))
            .overlay(RoundedRectangle(cornerRadius: 7).strokeBorder(.quaternary))
            .frame(maxWidth: 360)

            Text(find.status)
                .font(.callout)
                .monospacedDigit()
                .foregroundStyle(find.status == "No matches" ? Color.red : .secondary)
                .frame(minWidth: 70, alignment: .leading)

            HStack(spacing: 2) {
                Button { find.previous() } label: {
                    Image(systemName: "chevron.up").frame(width: 28, height: 24).contentShape(Rectangle())
                }
                .keyboardShortcut("g", modifiers: [.command, .shift])
                .help("Previous (⇧⌘G)")
                .accessibilityLabel("Previous match")
                Button { find.next() } label: {
                    Image(systemName: "chevron.down").frame(width: 28, height: 24).contentShape(Rectangle())
                }
                .keyboardShortcut("g", modifiers: .command)
                .help("Next (⌘G)")
                .accessibilityLabel("Next match")
            }
            .buttonStyle(.borderless)
            .disabled(find.matches.isEmpty)

            Spacer(minLength: 0)
            Button("Done") { close() }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 6)
        .background(Color(platformColor: .appBackground))
        .overlay(alignment: .bottom) { Divider() }
        .onAppear { focused = true }
    }
}
