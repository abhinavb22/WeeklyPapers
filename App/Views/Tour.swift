#if os(macOS)
import AppKit
#else
import UIKit
#endif
import SwiftUI

// Page tours: the ? at the top of a page dims the window and walks through it one spot at a time,
// with a short note next to each highlighted part. Views mark what a tour can point at with
// `.tourAnchor("id")`. The overlay is a transparent child window over the app window, so it can
// highlight anything in it (sidebar, list, toolbar) whichever SwiftUI hierarchy it lives in.

struct TourStep {
    var anchor: String?           // nil: a note in the middle, nothing highlighted
    var title: String
    var text: String
    var symbol: String
    var skipIfMissing = false     // leave the step out when there's nothing to point at (an empty list)
}

struct Tour {
    let id: String
    let steps: [TourStep]
}

enum Tours {
    /// The tour for a list page (Weekly and its journals, People, Collections).
    static func forList(_ item: SidebarItem) -> Tour {
        switch item {
        case .collections: collections
        case .people: people
        default: weekly
        }
    }

    private static func anyTime(_ id: String) -> TourStep {
        TourStep(anchor: "\(id).help", title: "Any time",
                 text: "Click ? for this tour again. The full guide is in Settings → Guide.",
                 symbol: "questionmark.circle")
    }

    static let weekly = Tour(id: "weekly", steps: [
        TourStep(anchor: "sidebar.weekly", title: "Getting here",
                 text: "Weekly is at the top of the sidebar. Open it to see each journal, PubMed, bioRxiv, medRxiv and arXiv on their own.",
                 symbol: "sidebar.left"),
        TourStep(anchor: "list.types", title: "Article types",
                 text: "Choose which kinds of papers show: research articles, reviews, news and more. The numbers count what's in the list.",
                 symbol: "square.stack.3d.up"),
        TourStep(anchor: "list.topics", title: "Your topics",
                 text: "Show only papers that match one or more of your topics. Add or edit topics in Settings → Filters.",
                 symbol: "line.3.horizontal.decrease.circle", skipIfMissing: true),
        TourStep(anchor: "list.row", title: "A paper",
                 text: "Click the title to read it. Under it is a short summary from the abstract. Right-click for more, like labels and Save File.",
                 symbol: "doc.text", skipIfMissing: true),
        TourStep(anchor: "list.actions", title: "Keep or skip",
                 text: "The bookmark keeps it in Collections. ? sets it aside for later, and ✕ dismisses it. Later and dismissed papers wait in their own sections.",
                 symbol: "bookmark", skipIfMissing: true),
        TourStep(anchor: "toolbar.refresh", title: "Updates",
                 text: "Nature and Cell update on Wednesdays, Science on Thursdays, PubMed, bioRxiv, medRxiv and arXiv on Sunday mornings (change in Settings). Refresh checks now.",
                 symbol: "arrow.clockwise"),
        anyTime("weekly"),
    ])

    static let people = Tour(id: "people", steps: [
        TourStep(anchor: "sidebar.people", title: "Getting here",
                 text: "People appears in the sidebar once you follow someone. Add researchers by name or ORCID iD in Settings → People.",
                 symbol: "sidebar.left"),
        TourStep(anchor: "list.people", title: "Who to show",
                 text: "Pick one or more people to see only their papers.",
                 symbol: "person.2"),
        TourStep(anchor: "list.types", title: "Article types",
                 text: "Choose which kinds of papers show. The numbers count what's in the list.",
                 symbol: "square.stack.3d.up"),
        TourStep(anchor: "list.row", title: "A paper",
                 text: "Click the title to read it. Right-click for labels, Save File and more.",
                 symbol: "doc.text", skipIfMissing: true),
        TourStep(anchor: "list.actions", title: "Keep or skip",
                 text: "The bookmark keeps it in Collections; ? sets it aside for later; ✕ dismisses it.",
                 symbol: "bookmark", skipIfMissing: true),
        TourStep(anchor: nil, title: "New papers",
                 text: "Each Sunday the app looks for new papers by the people you follow and adds them here.",
                 symbol: "calendar"),
        anyTime("people"),
    ])

    static let collections = Tour(id: "collections", steps: [
        TourStep(anchor: "sidebar.collections", title: "Getting here",
                 text: "Collections is in the sidebar. The number is how many papers you've kept.",
                 symbol: "sidebar.left"),
        TourStep(anchor: nil, title: "Adding papers",
                 text: "Click the bookmark next to any paper in Weekly, People or Imports. Saving a PDF adds the paper too, and so does the browser button.",
                 symbol: "bookmark.fill"),
        TourStep(anchor: "list.labels", title: "Filter and export",
                 text: "Show only Saved papers (with a PDF), or add a filter for one or more labels, or for papers with no label yet. The export menu makes a ZIP of the papers shown.",
                 symbol: "line.3.horizontal.decrease.circle"),
        TourStep(anchor: "list.row", title: "A paper",
                 text: "Click the title to read it. Right-click for labels, Save File and supplementary files. Drop PDFs on a paper to attach its PDF or supplementary files.",
                 symbol: "doc.text", skipIfMissing: true),
        TourStep(anchor: "list.actions", title: "Quick actions",
                 text: "DOI opens the paper online, the list adds it to My reading list, and ✕ removes it after a week (click again to keep it).",
                 symbol: "hand.tap", skipIfMissing: true),
        TourStep(anchor: "collections.citations", title: "Citations",
                 text: "Export citations for the papers shown, or all of Collections, as RIS, BibTeX or a formatted reference list.",
                 symbol: "quote.opening"),
        anyTime("collections"),
    ])

    static let readingList = Tour(id: "reading", steps: [
        TourStep(anchor: "sidebar.readingList", title: "Getting here",
                 text: "My reading list is in the sidebar. The number is how many papers are still to read.",
                 symbol: "sidebar.left"),
        TourStep(anchor: nil, title: "Adding papers",
                 text: "In Collections, click the list button next to a paper. It joins the end of “To read”.",
                 symbol: "text.badge.plus"),
        TourStep(anchor: "reading.row", title: "A paper to read",
                 text: "Click the circle to mark it read; it moves down to “Read”. Click the title to open it, and drag papers to change the order.",
                 symbol: "checkmark.circle", skipIfMissing: true),
        TourStep(anchor: "reading.filter", title: "By label",
                 text: "Show only the papers with one of your labels.",
                 symbol: "tag"),
        TourStep(anchor: nil, title: "On your desktop",
                 text: "The My Reading List widget shows the top 5 unread papers, and you can tick them off there too.",
                 symbol: "rectangle.on.rectangle"),
        anyTime("reading"),
    ])

    static let notes = Tour(id: "notes", steps: [
        TourStep(anchor: "sidebar.notes", title: "Getting here",
                 text: "Notes is in the sidebar. It lists every note you've written.",
                 symbol: "sidebar.left"),
        TourStep(anchor: "notes.filter", title: "Which notes",
                 text: "All notes, notes on a paper (Linked), or Standalone notes that aren't tied to one paper, such as a theme across several papers.",
                 symbol: "line.3.horizontal.decrease.circle"),
        TourStep(anchor: "notes.list", title: "Your notes",
                 text: "Pick a note to edit it. Right-click to open its paper, rename it, or open it in Obsidian.",
                 symbol: "list.bullet", skipIfMissing: true),
        TourStep(anchor: "notes.editor", title: "Writing",
                 text: "Markdown with live preview. Paste pictures and tables. A few lines under “My summary” show up in Collections and My reading list.",
                 symbol: "square.and.pencil"),
        TourStep(anchor: nil, title: "Where they live",
                 text: "Each note is a Markdown file in your folder's Notes/, ready for Obsidian. A paper's note also opens next to its PDF in the reader.",
                 symbol: "folder"),
        anyTime("notes"),
    ])

    static let imports = Tour(id: "imports", steps: [
        TourStep(anchor: "sidebar.imports", title: "Getting here",
                 text: "Imports is at the bottom of the sidebar. Use it to find papers that aren't in this week's lists.",
                 symbol: "sidebar.left"),
        TourStep(anchor: "imports.form", title: "Search",
                 text: "Fill in any of the fields (title words, author, journal, DOI or PMID) and press Search. It looks in PubMed, bioRxiv, medRxiv and arXiv.",
                 symbol: "magnifyingglass"),
        TourStep(anchor: "imports.pdfs", title: "PDFs you already have",
                 text: "Pick PDFs, or drop them anywhere on this page. Each is matched to its paper and can be added to Collections with its PDF.",
                 symbol: "doc.badge.plus"),
        TourStep(anchor: "imports.manual", title: "Anything else",
                 text: "A technical report, thesis or book chapter: type its details yourself, with its PDF if you have it.",
                 symbol: "square.and.pencil"),
        TourStep(anchor: "imports.results", title: "Results",
                 text: "Add a paper to Collections with its button. Click a title to read it; right-click to open it online.",
                 symbol: "list.bullet", skipIfMissing: true),
        anyTime("imports"),
    ])
}

// MARK: - Anchors

#if os(macOS)
@MainActor
final class TourAnchors {
    static let shared = TourAnchors()
    private final class Weak { weak var view: NSView?; init(_ v: NSView) { view = v } }
    private var views: [String: Weak] = [:]

    func register(_ id: String, _ view: NSView) { views[id] = Weak(view) }

    /// Where the view is on screen, if it's in a window and has a size.
    func screenRect(_ id: String) -> NSRect? {
        guard let v = views[id]?.view, let w = v.window, !v.isHiddenOrHasHiddenAncestor else { return nil }
        let r = w.convertToScreen(v.convert(v.bounds, to: nil))
        return r.width > 1 && r.height > 1 ? r : nil
    }
}

private struct TourAnchorView: NSViewRepresentable {
    let id: String
    func makeNSView(context: Context) -> NSView { Probe(id: id) }
    func updateNSView(_ nsView: NSView, context: Context) { TourAnchors.shared.register(id, nsView) }

    final class Probe: NSView {
        let id: String
        init(id: String) { self.id = id; super.init(frame: .zero) }
        required init?(coder: NSCoder) { fatalError() }
        override func viewDidMoveToWindow() {
            super.viewDidMoveToWindow()
            if window != nil { TourAnchors.shared.register(id, self) }
        }
        override func hitTest(_ point: NSPoint) -> NSView? { nil }   // never takes clicks
    }
}

extension View {
    /// Marks this view as something a page tour can highlight.
    @ViewBuilder func tourAnchor(_ id: String?) -> some View {
        if let id { background(TourAnchorView(id: id)) } else { self }
    }
}

#else
extension View {
    /// Page tours are Mac-only for now: nothing to mark on iPad.
    func tourAnchor(_ id: String?) -> some View { self }
}

#endif

extension EnvironmentValues {
    /// The paper row a page tour points at (the first one shown), if any.
    @Entry var tourRowID: String? = nil
}

#if os(macOS)
// MARK: - Running a tour

@MainActor @Observable
final class TourController {
    static let shared = TourController()

    private(set) var steps: [TourStep] = []
    private(set) var index = 0
    private(set) var tick = 0        // bumped when the window moves or resizes, to re-measure
    @ObservationIgnored private var overlay: NSWindow?
    @ObservationIgnored private weak var parent: NSWindow?
    @ObservationIgnored private var observers: [NSObjectProtocol] = []

    var current: TourStep? { steps.indices.contains(index) ? steps[index] : nil }
    var isLast: Bool { index == steps.count - 1 }

    func start(_ tour: Tour, in window: NSWindow? = NSApp.keyWindow) {
        guard let window else { return }
        end()
        steps = tour.steps.filter { s in !(s.skipIfMissing && s.anchor.flatMap(TourAnchors.shared.screenRect) == nil) }
        index = 0
        parent = window

        let panel = OverlayWindow(contentRect: window.frame, styleMask: .borderless, backing: .buffered, defer: false)
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false
        panel.isReleasedWhenClosed = false
        panel.contentView = NSHostingView(rootView: TourOverlay(controller: self))
        window.addChildWindow(panel, ordered: .above)
        panel.makeKeyAndOrderFront(nil)
        overlay = panel

        for name in [NSWindow.didResizeNotification, NSWindow.didMoveNotification] {
            observers.append(NotificationCenter.default.addObserver(forName: name, object: window, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.followParent() }
            })
        }
        observers.append(NotificationCenter.default.addObserver(forName: NSWindow.willCloseNotification, object: window, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.end() }
        })
    }

    func next() { if isLast { end() } else { index += 1 } }
    func back() { if index > 0 { index -= 1 } }

    func end() {
        observers.forEach(NotificationCenter.default.removeObserver)
        observers = []
        if let overlay { parent?.removeChildWindow(overlay); overlay.orderOut(nil); parent?.makeKey() }
        overlay = nil
        steps = []
        index = 0
    }

    private func followParent() {
        guard let parent, let overlay else { return }
        overlay.setFrame(parent.frame, display: true)
        tick += 1
    }

    /// The step's target in the overlay's own coordinates (top-left origin), or nil.
    func targetRect(for step: TourStep) -> CGRect? {
        _ = tick
        guard let id = step.anchor, let r = TourAnchors.shared.screenRect(id), let frame = overlay?.frame else { return nil }
        return CGRect(x: r.minX - frame.minX, y: frame.maxY - r.maxY, width: r.width, height: r.height)
    }

    private final class OverlayWindow: NSWindow {
        override var canBecomeKey: Bool { true }   // for Return / Esc
    }
}

private struct TourOverlay: View {
    let controller: TourController

    var body: some View {
        GeometryReader { geo in
            if let step = controller.current {
                let target = controller.targetRect(for: step)?.insetBy(dx: -6, dy: -6)
                ZStack(alignment: .topLeading) {
                    // Dim everything except the highlighted spot; clicks outside the card do nothing.
                    Path { p in
                        p.addRect(CGRect(origin: .zero, size: geo.size))
                        if let target { p.addRoundedRect(in: target, cornerSize: CGSize(width: 10, height: 10)) }
                    }
                    .fill(Color.black.opacity(0.45), style: FillStyle(eoFill: true))
                    .contentShape(Rectangle())
                    .onTapGesture {}

                    if let target {
                        RoundedRectangle(cornerRadius: 10)
                            .strokeBorder(Color.accentColor, lineWidth: 2.5)
                            .frame(width: target.width, height: target.height)
                            .offset(x: target.minX, y: target.minY)
                            .allowsHitTesting(false)
                    }

                    TourCard(controller: controller, step: step)
                        .frame(width: TourCard.width)
                        .fixedSize(horizontal: false, vertical: true)
                        .offset(cardOrigin(target: target, in: geo.size))
                }
                .animation(.snappy(duration: 0.25), value: controller.index)
            }
        }
        .ignoresSafeArea()
    }

    /// Beside a narrow target (sidebar), otherwise below it, or above when there's no room; centred
    /// when nothing is highlighted. Always kept inside the window.
    private func cardOrigin(target: CGRect?, in size: CGSize) -> CGSize {
        let w = TourCard.width, h = TourCard.estimatedHeight, gap: CGFloat = 14, margin: CGFloat = 12
        var x: CGFloat, y: CGFloat
        if let t = target {
            if t.width < 320, t.maxX + gap + w < size.width - margin {
                x = t.maxX + gap; y = t.midY - h / 2
            } else if t.maxY + gap + h < size.height - margin {
                x = t.midX - w / 2; y = t.maxY + gap
            } else if t.minY - gap - h > margin {
                x = t.midX - w / 2; y = t.minY - gap - h
            } else {
                x = (size.width - w) / 2; y = (size.height - h) / 2
            }
        } else {
            x = (size.width - w) / 2; y = (size.height - h) / 2
        }
        x = min(max(x, margin), size.width - w - margin)
        y = min(max(y, margin), size.height - h - margin)
        return CGSize(width: x, height: y)
    }
}

private struct TourCard: View {
    static let width: CGFloat = 330
    static let estimatedHeight: CGFloat = 170
    let controller: TourController
    let step: TourStep

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 10) {
                Image(systemName: step.symbol)
                    .font(.system(size: 15, weight: .semibold)).foregroundStyle(.white)
                    .frame(width: 30, height: 30)
                    .background(Color.accentColor.gradient, in: RoundedRectangle(cornerRadius: 8))
                Text(step.title).font(.headline)
                Spacer()
                Text("\(controller.index + 1) of \(controller.steps.count)")
                    .font(.caption).foregroundStyle(.secondary).monospacedDigit()
            }
            Text(step.text).font(.callout).fixedSize(horizontal: false, vertical: true)
            HStack {
                Button("End Tour") { controller.end() }
                    .linkButton()
                    .keyboardShortcut(.cancelAction)
                Spacer()
                if controller.index > 0 { Button("Back") { controller.back() } }
                Button(controller.isLast ? "Done" : "Next") { controller.next() }
                    .buttonStyle(.borderedProminent)
                    .keyboardShortcut(.defaultAction)
            }
        }
        .padding(16)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(.white.opacity(0.15)))
        .shadow(color: .black.opacity(0.3), radius: 16, y: 6)
    }
}

/// The ? at the top of a page: starts that page's tour.
struct TourButton: View {
    let tour: Tour
    var body: some View {
        Button { TourController.shared.start(tour) } label: { Label("Tour of This Page", systemImage: "questionmark.circle") }
            .help("A quick tour of this page")
            .tourAnchor("\(tour.id).help")
    }
}
#else
/// Page tours are Mac-only for now.
struct TourButton: View {
    let tour: Tour
    var body: some View { EmptyView() }
}
#endif
