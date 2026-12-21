import SwiftUI
import WebKit
import PDFKit

#if os(macOS)
import AppKit

struct WebViewContainer: NSViewRepresentable {
    let store: WebViewStore
    func makeNSView(context: Context) -> WKWebView { store.webView }
    func updateNSView(_ nsView: WKWebView, context: Context) {}
}

/// PDFKit viewer that remembers the last page per paper, with highlights, underlines and comments
/// (see PDFMarkup). The PDF is loaded from memory so the file can be rewritten when markups change.
struct PDFKitView: NSViewRepresentable {
    let url: URL
    let paperID: String
    let markup: PDFMarkup

    func makeNSView(context: Context) -> MarkupPDFView {
        let view = MarkupPDFView()
        view.autoScales = true
        view.displayMode = .singlePageContinuous
        view.displaysPageBreaks = true
        view.markup = markup
        context.coordinator.attach(view)
        load(into: view, context: context)
        return view
    }

    func updateNSView(_ view: MarkupPDFView, context: Context) {
        if context.coordinator.loadedURL != url {
            markup.saveNow()
            load(into: view, context: context)
        }
    }

    static func dismantleNSView(_ view: MarkupPDFView, coordinator: Coordinator) {
        view.markup?.saveNow()
    }

    private func load(into view: MarkupPDFView, context: Context) {
        context.coordinator.loadedURL = url
        // Memory-mapped: pages are read from disk as needed (fast to open, nothing copied), and the
        // mapping stays valid when a save swaps in a new file.
        let doc = (try? Data(contentsOf: url, options: .alwaysMapped)).flatMap { PDFDocument(data: $0) }
        view.document = doc
        markup.attach(view: view, url: url)
        // Start at the top of the last page read (the first page the first time). The pane is laid out
        // a few times as the window settles and PDFView keeps its middle point on resize, which used to
        // leave the page's top cut off; so go to the page's top again once the layout has settled
        // (unless the reader has moved on by then).
        let saved = UserDefaults.standard.integer(forKey: "lastPage.\(paperID)")
        let columns = UserDefaults.standard.string(forKey: PDFViewMode.key) == PDFViewMode.column.rawValue
        if let doc, let p = doc.page(at: saved > 0 && saved < doc.pageCount ? saved : 0) {
            DispatchQueue.main.async { view.go(to: p) }
            if !columns {
                for delay in [0.3, 0.8] {
                    DispatchQueue.main.asyncAfter(deadline: .now() + delay) {
                        if view.currentPage == p, !view.columnMode { view.go(to: p) }
                    }
                }
            }
        }
        // Column view (remembered): once the pane has its size, start on the left column.
        if columns {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) {
                if view.columnMode { view.fitColumn(side: 0) } else { view.columnMode = true }
            }
        }
    }

    func makeCoordinator() -> Coordinator { Coordinator(paperID: paperID, markup: markup) }

    final class Coordinator: NSObject {
        let paperID: String
        let markup: PDFMarkup
        var loadedURL: URL?
        init(paperID: String, markup: PDFMarkup) { self.paperID = paperID; self.markup = markup }

        func attach(_ view: PDFView) {
            NotificationCenter.default.addObserver(self, selector: #selector(pageChanged(_:)), name: .PDFViewPageChanged, object: view)
            NotificationCenter.default.addObserver(self, selector: #selector(selectionChanged(_:)), name: .PDFViewSelectionChanged, object: view)
            NotificationCenter.default.addObserver(self, selector: #selector(geometryChanged(_:)), name: .PDFViewScaleChanged, object: view)
            view.postsFrameChangedNotifications = true
            NotificationCenter.default.addObserver(self, selector: #selector(geometryChanged(_:)), name: NSView.frameDidChangeNotification, object: view)
            // PDFView scrolls inside its own scroll view; watch its clip view for scrolling.
            DispatchQueue.main.async { [weak self, weak view] in
                guard let self, let clip = view?.documentView?.enclosingScrollView?.contentView else { return }
                clip.postsBoundsChangedNotifications = true
                NotificationCenter.default.addObserver(self, selector: #selector(self.geometryChanged(_:)), name: NSView.boundsDidChangeNotification, object: clip)
                self.markup.updateAnchors()
            }
        }

        @MainActor @objc func geometryChanged(_ note: Notification) {
            markup.updateAnchors()
            markup.zoomChanged()
        }

        @objc func pageChanged(_ note: Notification) {
            guard let view = note.object as? PDFView, let page = view.currentPage, let doc = view.document else { return }
            UserDefaults.standard.set(doc.index(for: page), forKey: "lastPage.\(paperID)")
        }

        @MainActor @objc func selectionChanged(_ note: Notification) {
            markup.selectionChanged()
        }
    }
}

/// PDFView with Highlight / Underline / Comment on the right-click menu, and Edit / Remove when
/// right-clicking an existing mark.
final class MarkupPDFView: PDFView {
    /// Set on the reader's own pane only, so a pane can tell whether it is the main one.
    weak var markup: PDFMarkup?
    /// Set on extra PDF panes (which have no `markup`): the reader's markup.
    weak var copyOf: PDFMarkup?
    /// The reader's markup, whichever kind of pane this is: every tool goes through it, so highlight,
    /// underline, erase, comment and column view work in the pane being used, not only the first one.
    var owner: PDFMarkup? { markup ?? copyOf }

    /// This pane was clicked or zoomed: point the toolbar at it.
    private func takeFocus() {
        if let markup { markup.focus(copy: nil) } else { copyOf?.focus(copy: self) }
    }

    // MARK: Zoom
    // Handled here rather than left to PDFView: with autoScales on, the SwiftUI layout kept refitting
    // the page, so pinch and ⌘+/⌘− seemed to do nothing. Any zoom turns auto-fit off; Fit turns it back on.
    static let minZoom: CGFloat = 0.25, maxZoom: CGFloat = 6

    func setZoom(_ scale: CGFloat) {
        autoScales = false
        columnFitted = false
        scaleFactor = min(max(scale, Self.minZoom), Self.maxZoom)
    }
    func zoom(by factor: CGFloat) { setZoom(scaleFactor * factor) }
    /// Fit (⌘0): the page in page view, the current column in column view.
    func fitWidth() {
        if columnMode { fitColumn() } else { columnFitted = false; autoScales = true }
    }

    // MARK: Column view
    // Two-column papers read one column at a time: the column fills the pane, starting with the left one.
    // Columns are found from where the text lines sit on each page (single-column pages use their text width).

    var columnMode = false {
        didSet {
            guard columnMode != oldValue else { return }
            if columnMode { fitColumn(side: 0) } else { columnFitted = false; autoScales = true }
            owner?.zoomChanged()
        }
    }
    /// Zoom still set by column view (refits when the pane is resized); a manual zoom turns it off.
    private(set) var columnFitted = false
    private var columnSide = 0
    private var columnCache: [ObjectIdentifier: [CGRect]] = [:]
    /// Pages changed (another PDF, notes pages added): find the columns again.
    func clearColumnCache() { columnCache = [:] }

    override var document: PDFDocument? {
        didSet { columnCache = [:] }
    }

    /// The text columns of a page (page coordinates), left to right: one or two.
    func columns(of page: PDFPage) -> [CGRect] {
        if let cached = columnCache[ObjectIdentifier(page)] { return cached }
        let box = page.bounds(for: displayBox)
        var lines: [CGRect] = []
        for line in page.selection(for: box)?.selectionsByLine() ?? [] {
            let r = line.bounds(for: page)
            if r.width > 4, r.height > 2, r.height < 40 { lines.append(r) }
        }
        var result = [box.insetBy(dx: box.width * 0.06, dy: box.height * 0.04)]
        if lines.count >= 6 {
            let content = lines.dropFirst().reduce(lines[0]) { $0.union($1) }
            // Where text sits across the page, from lines narrower than most of the page (headings and
            // captions that span columns would fill the gutters). Columns are the stretches between
            // gutters: x positions almost no line crosses.
            let narrow = lines.filter { $0.width < content.width * 0.6 }
            let step: CGFloat = 2
            let bins = max(Int(content.width / step), 1)
            var cover = [Int](repeating: 0, count: bins)
            for r in narrow {
                let a = max(Int((r.minX - content.minX) / step), 0), b = min(Int((r.maxX - content.minX) / step), bins - 1)
                if a <= b { for k in a...b { cover[k] += 1 } }
            }
            let gapLimit = max(1, narrow.count / 10)   // a few figure labels may cross a gutter
            var segments: [(CGFloat, CGFloat)] = []
            var start: Int?
            for k in 0...bins {
                let filled = k < bins && cover[k] > gapLimit
                if filled, start == nil { start = k }
                if !filled, let s0 = start {
                    segments.append((content.minX + CGFloat(s0) * step, content.minX + CGFloat(k) * step))
                    start = nil
                }
            }
            let columns = segments.filter { $0.1 - $0.0 >= content.width * 0.15 }
            if narrow.count >= 5, (2...4).contains(columns.count) {
                result = columns.map { CGRect(x: $0.0, y: content.minY, width: $0.1 - $0.0, height: content.height) }
            } else {
                result = [content]
            }
        }
        columnCache[ObjectIdentifier(page)] = result
        return result
    }

    /// The page and page point at the top-left corner of the pane.
    private func visibleTopLeft() -> (PDFPage, CGPoint)? {
        let pt = NSPoint(x: bounds.minX + 1, y: isFlipped ? bounds.minY + 1 : bounds.maxY - 1)
        guard let page = page(for: pt, nearest: true) else { return nil }
        return (page, convert(pt, to: page))
    }

    /// Scrolls so that a page point is at the top-left corner of the pane.
    private func scrollTopLeft(to p: CGPoint, on page: PDFPage) {
        guard let doc = documentView, let scroll = doc.enclosingScrollView else { return }
        let clip = scroll.contentView
        let inDoc = doc.convert(convert(p, from: page), from: self)
        let origin = NSPoint(x: inDoc.x, y: doc.isFlipped ? inDoc.y : inDoc.y - clip.bounds.height)
        clip.scroll(to: clip.constrainBoundsRect(NSRect(origin: origin, size: clip.bounds.size)).origin)
        scroll.reflectScrolledClipView(clip)
    }

    /// Zooms so one column fills the pane. Without a target page it keeps the part of the page you're on;
    /// with one (next/previous column) it goes to the top of that column.
    func fitColumn(side: Int? = nil, on target: PDFPage? = nil) {
        guard bounds.width > 50, let (current, point) = visibleTopLeft() else { return }
        let page = target ?? current
        let cols = columns(of: page)
        let s = min(max(side ?? columnSide, 0), cols.count - 1)
        columnSide = s
        let col = cols[s], pad: CGFloat = 8
        autoScales = false
        scaleFactor = min(max(bounds.width / (col.width + pad * 2), Self.minZoom), Self.maxZoom)
        layoutDocumentView()
        let top = min(col.maxY + pad, page.bounds(for: displayBox).maxY)
        scrollTopLeft(to: CGPoint(x: col.minX - pad, y: target == nil && page == current ? point.y : top), on: page)
        columnFitted = true
        owner?.zoomChanged()
    }

    /// Next / previous column: left → right on the same page, then the left column of the next page.
    func moveColumn(_ step: Int) {
        guard let doc = document, let (page, _) = visibleTopLeft() else { return }
        if !columnMode { columnMode = true }
        var index = doc.index(for: page)
        var side = columnSide + step
        let count = columns(of: page).count
        if side >= count { index += 1; side = 0 }
        if side < 0 {
            index -= 1
            guard index >= 0, let prev = doc.page(at: index) else { return }
            side = columns(of: prev).count - 1
        }
        guard index < doc.pageCount, let target = doc.page(at: index) else { return }
        fitColumn(side: side, on: target)
    }

    override func setFrameSize(_ newSize: NSSize) {
        let changed = abs(newSize.width - frame.width) > 1
        super.setFrameSize(newSize)
        if changed, columnMode, columnFitted {
            DispatchQueue.main.async { [weak self] in self?.fitColumn() }
        }
    }

    override func magnify(with event: NSEvent) {   // trackpad pinch
        takeFocus()
        zoom(by: 1 + event.magnification)
    }

    override func scrollWheel(with event: NSEvent) {   // ⌘ + scroll / mouse wheel
        if event.modifierFlags.contains(.command) {
            takeFocus()
            let delta = event.hasPreciseScrollingDeltas ? event.scrollingDeltaY / 200 : event.scrollingDeltaY / 20
            zoom(by: 1 + delta)
        } else {
            super.scrollWheel(with: event)
        }
    }

    override func smartMagnify(with event: NSEvent) {   // two-finger double tap
        takeFocus()
        if autoScales || columnFitted { setZoom(scaleFactor * 1.6) } else { fitWidth() }
    }

    // When a selection gesture ends, tell the markup (it marks the text in highlight/underline mode).
    // PDFView may track the drag inside mouseDown, so check after both; the second call finds
    // nothing selected and does nothing.
    override func mouseDown(with event: NSEvent) {
        takeFocus()
        // Eraser: a click on a mark removes it (instead of starting a selection).
        if owner?.activeTool == .erase {
            let point = convert(event.locationInWindow, from: nil)
            if let page = page(for: point, nearest: false),
               let hit = page.annotation(at: convert(point, to: page)),
               owner?.eraseMark(at: hit) == true { return }
        }
        super.mouseDown(with: event)
        DispatchQueue.main.async { [weak self] in self?.owner?.selectionFinished() }
    }

    override func mouseUp(with event: NSEvent) {
        super.mouseUp(with: event)
        DispatchQueue.main.async { [weak self] in self?.owner?.selectionFinished() }
    }

    override func cancelOperation(_ sender: Any?) {
        if owner?.activeTool != nil { owner?.activeTool = nil } else { super.cancelOperation(sender) }
    }

    override func keyDown(with event: NSEvent) {
        if event.keyCode == 53, owner?.activeTool != nil { owner?.activeTool = nil; return }   // Esc
        super.keyDown(with: event)
    }

    override func keyUp(with event: NSEvent) {
        super.keyUp(with: event)
        takeFocus()
        owner?.selectionChanged()
    }

    override func menu(for event: NSEvent) -> NSMenu? {
        let menu = super.menu(for: event) ?? NSMenu()
        takeFocus()
        guard let markup = owner else { return menu }
        var items: [NSMenuItem] = []
        let point = convert(event.locationInWindow, from: nil)
        if let page = page(for: point, nearest: false),
           let hit = page.annotation(at: convert(point, to: page)),
           let mark = markup.mark(containing: hit) {
            items.append(ClosureMenuItem(mark.comment.isEmpty ? "Add Comment…" : "Edit Comment…") { markup.beginEditing(mark) })
            items.append(ClosureMenuItem("Remove \(mark.kind.rawValue)") { markup.remove(mark) })
        } else if let sel = currentSelection, !(sel.string ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            items.append(ClosureMenuItem("Highlight (\(markup.color.title))") { markup.highlight() })
            items.append(ClosureMenuItem("Underline (\(markup.color.title))") { markup.underline() })
            items.append(ClosureMenuItem("Add Comment…") { markup.beginComment() })
        }
        guard !items.isEmpty else { return menu }
        items.append(.separator())
        for (i, item) in items.enumerated() { menu.insertItem(item, at: i) }
        return menu
    }
}

/// An NSMenuItem that runs a closure.
final class ClosureMenuItem: NSMenuItem {
    private let handler: () -> Void
    init(_ title: String, _ handler: @escaping () -> Void) {
        self.handler = handler
        super.init(title: title, action: #selector(fire), keyEquivalent: "")
        target = self
    }
    required init(coder: NSCoder) { fatalError() }
    @objc private func fire() { handler() }
}

/// An extra pane with the same PDF (same document, so highlights and comments show in every pane), with
/// its own page and zoom. Opens at the page the main pane is on.
struct PDFCopyPane: View {
    let markup: PDFMarkup
    let number: Int
    /// Moves this copy to a window of its own, at the same place and zoom.
    let onPopOut: (PDFCopyState?, CGSize) -> Void
    let onClose: () -> Void

    var body: some View {
        // No header bar, so the copy lines up with the main pane; small pop-out and close buttons float in
        // the corner while the pointer is over the pane.
        PDFCopyView(markup: markup, document: markup.document, startPage: markup.activeView?.currentPage, marksVersion: markup.marksVersion, ref: ref)
            .overlay(alignment: .topTrailing) {
                if hovering {
                    HStack(spacing: 6) {
                        corner("pip.exit", help: "Open in new window") {
                            onPopOut(ref.view.map { PDFCopyState($0) }, ref.view?.bounds.size ?? .zero)
                        }
                        corner("xmark", help: "Close pane", action: onClose)
                    }
                    .padding(8)
                }
            }
            .onHover { hovering = $0 }
    }

    private func corner(_ symbol: String, help: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol).font(.system(size: 11, weight: .semibold))
                .frame(width: 22, height: 22)
                .background(.regularMaterial, in: Circle())
        }
        .buttonStyle(.plain)
        .help(help)
    }

    @State private var hovering = false
    @State private var ref = PDFCopyRef()
}

struct PDFCopyView: NSViewRepresentable {
    let markup: PDFMarkup
    let document: PDFDocument?
    let startPage: PDFPage?
    let marksVersion: Int
    let ref: PDFCopyRef
    /// Set in a popped-out window: open where the pane was.
    var state: PDFCopyState? = nil

    func makeNSView(context: Context) -> MarkupPDFView {
        let view = MarkupPDFView()
        view.copyOf = markup
        ref.view = view
        // Keep the toolbar's zoom % and tool state in step while this pane is the one being used.
        context.coordinator.observe(view, markup: markup)
        view.autoScales = true
        view.displayMode = .singlePageContinuous
        view.displaysPageBreaks = true
        view.document = document
        if let startPage {
            DispatchQueue.main.async { view.go(to: startPage) }
        }
        if let state {
            if let scale = state.scale { view.setZoom(scale) }
            // Again once the new window's layout has settled (PDFView keeps its middle point on resize).
            for delay in [0, 0.15] {
                DispatchQueue.main.asyncAfter(deadline: .now() + delay) {
                    if let d = state.destination { view.go(to: d) }
                }
            }
            if state.column {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) {
                    view.columnMode = true
                    if let scale = state.scale { view.setZoom(scale) }   // zoomed by hand in column view
                }
            }
            return view
        }
        // Open in the view mode the reader is in (column view is remembered), once the pane has its size.
        if UserDefaults.standard.string(forKey: PDFViewMode.key) == PDFViewMode.column.rawValue {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { view.columnMode = true }
        }
        return view
    }

    func updateNSView(_ view: MarkupPDFView, context: Context) {
        if view.document !== document { view.document = document }
        _ = marksVersion
        view.documentView?.needsDisplay = true   // highlights added in another pane
    }

    /// Closing the pane hands the zoom controls back to the main PDF.
    static func dismantleNSView(_ view: MarkupPDFView, coordinator: Coordinator) {
        coordinator.stop()
        if view.copyOf?.focusedCopy === view { view.copyOf?.focus(copy: nil) }
    }

    func makeCoordinator() -> Coordinator { Coordinator() }

    final class Coordinator {
        private var observers: [NSObjectProtocol] = []

        func observe(_ view: MarkupPDFView, markup: PDFMarkup) {
            let center = NotificationCenter.default
            observers.append(center.addObserver(forName: .PDFViewScaleChanged, object: view, queue: .main) { [weak markup] _ in
                MainActor.assumeIsolated { markup?.zoomChanged() }
            })
            observers.append(center.addObserver(forName: .PDFViewSelectionChanged, object: view, queue: .main) { [weak markup] _ in
                MainActor.assumeIsolated { markup?.selectionChanged() }
            })
        }

        func stop() {
            for o in observers { NotificationCenter.default.removeObserver(o) }
            observers = []
        }

        deinit { stop() }
    }
}
#endif
