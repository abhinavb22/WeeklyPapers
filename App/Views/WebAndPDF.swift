import SwiftUI
import WebKit
import PDFKit

/// Owns a WKWebView that shares cookies with the rest of the app (so a library sign-in sticks),
/// and can capture a PDF when a navigation lands on one.
@MainActor
final class WebViewStore: NSObject, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    let webView: WKWebView
    /// When set, a navigation that returns a PDF is saved here instead of being displayed.
    var pdfDestination: URL?
    var onPDFDownloaded: ((URL) -> Void)?
    /// Called when a page can't load (e.g. too many redirects).
    var onLoadFailed: ((String) -> Void)?

    override init() {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        webView = WKWebView(frame: .zero, configuration: config)
        super.init()
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsBackForwardNavigationGestures = true
    }

    func load(_ url: URL) { webView.load(URLRequest(url: url)) }

    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse) async -> WKNavigationResponsePolicy {
        if pdfDestination != nil, navigationResponse.response.mimeType == "application/pdf" { return .download }
        return .allow
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        report(error)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        report(error)
    }

    private func report(_ error: Error) {
        let e = error as NSError
        // Cancelled loads and a navigation turning into a download aren't failures.
        if e.domain == NSURLErrorDomain && e.code == NSURLErrorCancelled { return }
        if e.domain == "WebKitErrorDomain" && e.code == 102 { return }
        onLoadFailed?(e.localizedDescription)
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    // Sign-in pages sometimes open links in a new window; keep them in this one.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if navigationAction.targetFrame == nil { webView.load(navigationAction.request) }
        return nil
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String) async -> URL? {
        guard let dest = pdfDestination else { return nil }
        try? FileManager.default.createDirectory(at: dest.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? FileManager.default.removeItem(at: dest)
        return dest
    }

    func downloadDidFinish(_ download: WKDownload) {
        if let dest = pdfDestination { onPDFDownloaded?(dest) }
    }
}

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

// MARK: - Highlights, underlines, comments

/// Colours offered for highlights and underlines.
enum MarkColor: String, CaseIterable, Identifiable {
    case yellow, green, blue, pink, purple
    var id: String { rawValue }
    var title: String { rawValue.capitalized }
    var nsColor: NSColor {
        switch self {
        case .yellow: NSColor(red: 1.0, green: 0.86, blue: 0.2, alpha: 1)
        case .green: NSColor(red: 0.45, green: 0.86, blue: 0.4, alpha: 1)
        case .blue: NSColor(red: 0.45, green: 0.7, blue: 1.0, alpha: 1)
        case .pink: NSColor(red: 1.0, green: 0.5, blue: 0.7, alpha: 1)
        case .purple: NSColor(red: 0.72, green: 0.55, blue: 1.0, alpha: 1)
        }
    }
    var color: Color { Color(nsColor: nsColor) }

    /// A filled dot as a real coloured image. (Menus draw SF Symbols in one colour, so a tinted
    /// symbol shows up blank there.)
    var swatch: NSImage {
        let size = NSSize(width: 14, height: 14)
        let image = NSImage(size: size, flipped: false) { rect in
            nsColor.setFill()
            NSBezierPath(ovalIn: rect.insetBy(dx: 1, dy: 1)).fill()
            NSColor.black.withAlphaComponent(0.25).setStroke()
            let ring = NSBezierPath(ovalIn: rect.insetBy(dx: 1, dy: 1)); ring.lineWidth = 1; ring.stroke()
            return true
        }
        image.isTemplate = false
        return image
    }
}

/// The markups in the open PDF and the actions on them. Each highlight/underline is one PDF
/// annotation per line, tied together by a shared name ("wp-<id>-<n>"); a comment is the text of a
/// highlight (shown on hover, in the Notes panel, and in Preview/Acrobat). Changes are written back
/// into the PDF file shortly after they're made.
@Observable @MainActor
final class PDFMarkup {
    enum Kind: String { case highlight = "Highlight", underline = "Underline", note = "Note", other = "Markup", erase = "Erase" }

    /// One mark: all the annotations (lines) that belong together.
    struct Mark: Identifiable {
        let id: String
        let kind: Kind
        let color: Color
        let quote: String
        let comment: String
        let pageIndex: Int
        let annotations: [PDFAnnotation]
    }

    /// What the comment alert is editing.
    enum CommentTarget {
        case new(PDFSelection)
        case existing(Mark)
    }

    @ObservationIgnored weak var view: PDFView?
    /// Set when this is a supplementary PDF ("Suppl." or "Suppl. <file>"): quotes say "Suppl. p. 3".
    @ObservationIgnored var supplementLabel: String?
    /// "p. 3", or "Suppl. p. 3" in a supplementary PDF.
    func pageLabel(_ index: Int) -> String {
        supplementLabel.map { "\($0) p. \(index + 1)" } ?? "p. \(index + 1)"
    }
    @ObservationIgnored private var url: URL?
    @ObservationIgnored private var dirty = false
    @ObservationIgnored private var saveTask: Task<Void, Never>?

    var hasSelection = false
    /// The open PDF, shared with extra PDF panes (so highlights show in all of them).
    var document: PDFDocument?
    /// Changes whenever marks change, so extra PDF panes redraw.
    var marksVersion = 0
    /// The PDF's zoom (1 = 100%) and whether it's fitting the page to the window, for the toolbar.
    var zoom: CGFloat = 1
    var fitting = true
    /// Column view is on and still fitting the column (for the toolbar).
    var columnFitted = false

    var pdfView: MarkupPDFView? { view as? MarkupPDFView }

    func zoomChanged() {
        guard let view else { return }
        if abs(view.scaleFactor - zoom) > 0.001 { zoom = view.scaleFactor }
        if view.autoScales != fitting { fitting = view.autoScales }
        let col = pdfView?.columnFitted ?? false
        if col != columnFitted { columnFitted = col }
    }
    /// Highlight or underline "mode": while on, every text selection gets marked as soon as the
    /// mouse is released. Turned off by clicking the button again or pressing Esc.
    /// Erase mode: clicking a mark, or selecting text over marks, removes them.
    var activeTool: Kind?
    /// Short hint shown in the reader (e.g. "Select some text first").
    var hint: String?
    @ObservationIgnored private var hintTask: Task<Void, Never>?
    var marks: [Mark] = []
    var commentTarget: CommentTarget?
    var commentDraft = ""
    var saveError: String?
    var color: MarkColor = MarkColor(rawValue: UserDefaults.standard.string(forKey: "markColor") ?? "") ?? .yellow {
        didSet { UserDefaults.standard.set(color.rawValue, forKey: "markColor") }
    }

    func attach(view: PDFView, url: URL) {
        self.view = view
        self.url = url
        document = view.document
        dirty = false
        hasSelection = false
        activeTool = nil
        marks = []
        anchors = [:]
        // Read the marks just after the first page is on screen, not before.
        DispatchQueue.main.async { [weak self, weak view] in
            guard let self, let view, self.view === view else { return }
            self.loadMarks()
        }
    }

    private func loadMarks() {
        reloadMarks()
        // Comments made by the first version sat on every line (an icon per line): keep the first only.
        var fixed = false
        for mark in marks where mark.annotations.count > 1 {
            for a in mark.annotations.dropFirst() where a.contents != nil { a.contents = nil; fixed = true }
            if mark.annotations[0].contents == nil, !mark.comment.isEmpty { mark.annotations[0].contents = mark.comment }
        }
        if fixed { changed() }
        updateAnchors()
    }

    // MARK: Comment positions (for the comments pane)

    /// Where each comment's text sits in the PDF view, in points from the view's top. Updated on
    /// scroll, zoom and resize so the comments pane can line its cards up with the text.
    var anchors: [String: CGFloat] = [:]

    var comments: [Mark] { marks.filter { !$0.comment.isEmpty } }

    func updateAnchors() {
        guard let view else { anchors = [:]; return }
        var result: [String: CGFloat] = [:]
        for mark in comments {
            guard let a = mark.annotations.first, let page = a.page else { continue }
            let r = view.convert(a.bounds, from: page)
            result[mark.id] = view.isFlipped ? r.minY : view.bounds.height - r.maxY
        }
        if result != anchors { anchors = result }
    }

    func selectionChanged() {
        hasSelection = selectionNow() != nil
    }

    /// The text selected in the PDF right now, read straight from the view.
    private func selectionNow() -> PDFSelection? {
        guard let sel = view?.currentSelection,
              !(sel.string ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        return sel
    }

    private func needSelection() {
        hint = "Select some text in the PDF first, then click Comment."
        hintTask?.cancel()
        hintTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(4))
            if !Task.isCancelled { self?.hint = nil }
        }
    }

    // MARK: Adding

    func highlight() { add(.highlight, comment: nil) }
    func underline() { add(.underline, comment: nil) }

    /// Toolbar Highlight/Underline: with text selected, mark it now; otherwise switch the mode on/off.
    func toolTapped(_ kind: Kind) {
        if activeTool == nil, let sel = selectionNow() {
            if kind == .erase { erase(in: sel) } else { add(kind, comment: nil) }
        } else {
            activeTool = activeTool == kind ? nil : kind
        }
    }

    /// After a selection gesture ends: in highlight/underline mode, mark what was selected; in erase
    /// mode, remove the marks under it.
    func selectionFinished() {
        selectionChanged()
        guard let tool = activeTool, let sel = selectionNow() else { return }
        if tool == .erase { erase(in: sel) } else { add(tool, comment: nil) }
    }

    /// Asks for the comment text; the selection is kept so it survives the alert taking focus.
    func beginComment() {
        guard let sel = selectionNow()?.copy() as? PDFSelection else { needSelection(); return }
        commentDraft = ""
        commentTarget = .new(sel)
    }

    func beginEditing(_ mark: Mark) {
        commentDraft = mark.comment
        commentTarget = .existing(mark)
    }

    /// Called by the comment alert's OK button.
    func finishComment() {
        let text = commentDraft.trimmingCharacters(in: .whitespacesAndNewlines)
        switch commentTarget {
        case .new(let sel): add(.highlight, comment: text.isEmpty ? nil : text, selection: sel)
        case .existing(let mark):
            setComment(text.isEmpty ? nil : text, on: mark.annotations)
        case nil: break
        }
        commentTarget = nil
    }

    private func add(_ kind: Kind, comment: String?, selection: PDFSelection? = nil) {
        guard let view, let sel = selection ?? selectionNow() else { needSelection(); return }
        let group = "wp-" + UUID().uuidString.prefix(8).lowercased()
        var n = 0
        var created: [(PDFAnnotation, PDFPage)] = []
        for line in sel.selectionsByLine() {
            for page in line.pages {
                let b = line.bounds(for: page)
                guard b.width > 1, b.height > 1 else { continue }
                let a = PDFAnnotation(bounds: b, forType: kind == .underline ? .underline : .highlight, withProperties: nil)
                a.color = kind == .underline ? color.nsColor : color.nsColor.withAlphaComponent(0.55)
                // Corners relative to the annotation's origin: top-left, top-right, bottom-left, bottom-right.
                a.quadrilateralPoints = [NSPoint(x: 0, y: b.height), NSPoint(x: b.width, y: b.height),
                                         NSPoint(x: 0, y: 0), NSPoint(x: b.width, y: 0)].map { NSValue(point: $0) }
                a.setValue("\(group)-\(n)", forAnnotationKey: .name)
                if let comment, n == 0 { a.contents = comment }   // first line only: one comment icon
                created.append((a, page))
                n += 1
            }
        }
        guard n > 0 else { return }
        addAnnotations(created, action: comment == nil ? kind.rawValue : "Comment")
        view.clearSelection()
        hasSelection = false
        hint = nil
    }

    // MARK: Removing / going to

    func remove(_ mark: Mark) {
        removeAnnotations(mark.annotations, action: "Remove \(mark.kind.rawValue)")
    }

    // MARK: Erase

    /// Removes every mark that overlaps the selection.
    func erase(in sel: PDFSelection) {
        var hit: [PDFAnnotation] = []
        for mark in marks where mark.kind != .note {
            let overlaps = mark.annotations.contains { a in
                guard let page = a.page else { return false }
                return sel.selectionsByLine().contains { line in
                    line.pages.contains(page) && line.bounds(for: page).intersects(a.bounds)
                }
            }
            if overlaps { hit += mark.annotations }
        }
        view?.clearSelection()
        hasSelection = false
        guard !hit.isEmpty else { return }
        removeAnnotations(hit, action: "Erase")
    }

    /// Eraser click: removes the mark under the point. Returns false if there was none.
    func eraseMark(at annotation: PDFAnnotation) -> Bool {
        guard let mark = mark(containing: annotation) else { return false }
        removeAnnotations(mark.annotations, action: "Erase")
        return true
    }

    // MARK: Changes with undo (⌘Z / Edit ▸ Undo, and the toolbar's Undo)

    private var undoManager: UndoManager? { view?.undoManager }

    func undo() { undoManager?.undo() }
    func redo() { undoManager?.redo() }

    private func addAnnotations(_ pairs: [(PDFAnnotation, PDFPage)], action: String) {
        for (a, page) in pairs { page.addAnnotation(a) }
        undoManager?.registerUndo(withTarget: self) { m in
            MainActor.assumeIsolated { m.removeAnnotations(pairs.map(\.0), action: action) }
        }
        undoManager?.setActionName(action)
        changed()
    }

    private func removeAnnotations(_ anns: [PDFAnnotation], action: String) {
        let pairs = anns.compactMap { a in a.page.map { (a, $0) } }
        for (a, page) in pairs { page.removeAnnotation(a) }
        undoManager?.registerUndo(withTarget: self) { m in
            MainActor.assumeIsolated { m.addAnnotations(pairs, action: action) }
        }
        undoManager?.setActionName(action)
        changed()
    }

    private func setComment(_ text: String?, on anns: [PDFAnnotation]) {
        let old = anns.compactMap(\.contents).first
        for (i, a) in anns.enumerated() { a.contents = i == 0 ? text : nil }
        undoManager?.registerUndo(withTarget: self) { m in
            MainActor.assumeIsolated { m.setComment(old, on: anns) }
        }
        undoManager?.setActionName("Comment")
        changed()
    }

    func go(to mark: Mark) {
        guard let a = mark.annotations.first, let page = a.page else { return }
        view?.go(to: a.bounds.insetBy(dx: -40, dy: -80), on: page)
    }

    /// The mark an annotation belongs to (for the right-click menu).
    func mark(containing annotation: PDFAnnotation) -> Mark? {
        marks.first { $0.annotations.contains { $0 === annotation } }
    }

    // MARK: Reading marks from the document

    func reloadMarks() {
        guard let doc = view?.document else { marks = []; return }
        var result: [Mark] = []
        for i in 0..<doc.pageCount {
            guard let page = doc.page(at: i) else { continue }
            var groups: [String: [PDFAnnotation]] = [:]
            var order: [String] = []
            for a in page.annotations {
                let type = (a.type ?? "").replacingOccurrences(of: "/", with: "")
                guard ["Highlight", "Underline", "StrikeOut", "Squiggly", "Text"].contains(type) else { continue }
                let name = a.value(forAnnotationKey: .name) as? String ?? ""
                let key = name.hasPrefix("wp-") ? String(name[..<(name.lastIndex(of: "-") ?? name.endIndex)])
                                                : "obj-\(ObjectIdentifier(a).hashValue)"
                if groups[key] == nil { order.append(key) }
                groups[key, default: []].append(a)
            }
            for key in order {
                let anns = groups[key]!
                let first = anns[0]
                let type = (first.type ?? "").replacingOccurrences(of: "/", with: "")
                let kind: Kind = type == "Highlight" ? .highlight : type == "Underline" ? .underline : type == "Text" ? .note : .other
                let quote = kind == .note ? "" : anns.compactMap { page.selection(for: $0.bounds)?.string }
                    .joined(separator: " ").replacingOccurrences(of: "\n", with: " ")
                result.append(Mark(id: "\(i)-\(key)", kind: kind, color: Color(nsColor: first.color.withAlphaComponent(1)),
                                   quote: quote.trimmingCharacters(in: .whitespaces), comment: anns.compactMap(\.contents).first ?? "",
                                   pageIndex: i, annotations: anns))
            }
        }
        marks = result
        marksVersion += 1
    }

    // MARK: Saving into the PDF

    private func changed() {
        reloadMarks()
        updateAnchors()
        dirty = true
        saveTask?.cancel()
        saveTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(1.5))
            guard !Task.isCancelled else { return }
            self?.saveNow()
        }
    }

    /// Writes pending markups into the PDF file. The PDF is turned into data here (PDFKit needs the
    /// main thread for that); the disk write happens in the background, one at a time, via a
    /// temporary file that is then swapped in.
    func saveNow() {
        saveTask?.cancel()
        guard dirty, let url, let data = view?.document?.dataRepresentation() else { return }
        dirty = false
        Self.writeQueue.async {
            do {
                try data.write(to: url, options: .atomic)
                DispatchQueue.main.async { [weak self] in self?.saveError = nil }
            } catch {
                let message = "Couldn't save your highlights into the PDF: \(error.localizedDescription)"
                DispatchQueue.main.async { [weak self] in self?.saveError = message; self?.dirty = true }
            }
        }
    }

    /// Notes pages at the end of the PDF ("Add Notes to Paper"): the old ones out, the new ones in.
    func replaceNotesPages(with notes: PDFDocument?) -> Int {
        guard let doc = view?.document else { return 0 }
        let removed = NotesPDF.replaceNotesPages(in: doc, with: notes)
        pdfView?.clearColumnCache()
        if removed > 0 || notes != nil {
            view?.layoutDocumentView()
            changed()
        }
        return removed
    }

    /// Waits until every save started so far is on disk (before copying the file somewhere).
    func flush() async {
        saveNow()
        await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
            Self.writeQueue.async { done.resume() }
        }
    }

    private static let writeQueue = DispatchQueue(label: "WeeklyPapers.pdf-markup-save", qos: .userInitiated)
}

/// PDFView with Highlight / Underline / Comment on the right-click menu, and Edit / Remove when
/// right-clicking an existing mark.
final class MarkupPDFView: PDFView {
    weak var markup: PDFMarkup?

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
            markup?.zoomChanged()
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
        markup?.zoomChanged()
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
        zoom(by: 1 + event.magnification)
    }

    override func scrollWheel(with event: NSEvent) {   // ⌘ + scroll / mouse wheel
        if event.modifierFlags.contains(.command) {
            let delta = event.hasPreciseScrollingDeltas ? event.scrollingDeltaY / 200 : event.scrollingDeltaY / 20
            zoom(by: 1 + delta)
        } else {
            super.scrollWheel(with: event)
        }
    }

    override func smartMagnify(with event: NSEvent) {   // two-finger double tap
        if autoScales || columnFitted { setZoom(scaleFactor * 1.6) } else { fitWidth() }
    }

    // When a selection gesture ends, tell the markup (it marks the text in highlight/underline mode).
    // PDFView may track the drag inside mouseDown, so check after both; the second call finds
    // nothing selected and does nothing.
    override func mouseDown(with event: NSEvent) {
        // Eraser: a click on a mark removes it (instead of starting a selection).
        if markup?.activeTool == .erase {
            let point = convert(event.locationInWindow, from: nil)
            if let page = page(for: point, nearest: false),
               let hit = page.annotation(at: convert(point, to: page)),
               markup?.eraseMark(at: hit) == true { return }
        }
        super.mouseDown(with: event)
        DispatchQueue.main.async { [weak self] in self?.markup?.selectionFinished() }
    }

    override func mouseUp(with event: NSEvent) {
        super.mouseUp(with: event)
        DispatchQueue.main.async { [weak self] in self?.markup?.selectionFinished() }
    }

    override func cancelOperation(_ sender: Any?) {
        if markup?.activeTool != nil { markup?.activeTool = nil } else { super.cancelOperation(sender) }
    }

    override func keyDown(with event: NSEvent) {
        if event.keyCode == 53, markup?.activeTool != nil { markup?.activeTool = nil; return }   // Esc
        super.keyDown(with: event)
    }

    override func keyUp(with event: NSEvent) {
        super.keyUp(with: event)
        markup?.selectionChanged()
    }

    override func menu(for event: NSEvent) -> NSMenu? {
        let menu = super.menu(for: event) ?? NSMenu()
        guard let markup else { return menu }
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

/// Word-style comments pane: each comment as a card beside the PDF, lined up with its highlighted
/// text and following it while you scroll. Cards that would overlap are pushed down.
struct CommentsPane: View {
    let markup: PDFMarkup

    var body: some View {
        let visible = markup.comments.filter { markup.anchors[$0.id] != nil }
        ZStack(alignment: .topLeading) {
            Color(nsColor: .windowBackgroundColor)
            if markup.comments.isEmpty {
                VStack(spacing: 6) {
                    Image(systemName: "text.bubble").font(.title2)
                    Text("No comments").font(.headline)
                    Text("Select text and click Comment (⌃⌘M).").font(.caption).multilineTextAlignment(.center)
                }
                .foregroundStyle(.secondary)
                .frame(maxWidth: .infinity)
                .padding(.top, 40)
            } else {
                MarginLayout {
                    ForEach(visible) { mark in
                        CommentCard(mark: mark, markup: markup)
                            .layoutValue(key: AnchorY.self, value: markup.anchors[mark.id] ?? 0)
                    }
                }
                .padding(.horizontal, 10)
            }
        }
        .clipped()
    }
}

private struct CommentCard: View {
    let mark: PDFMarkup.Mark
    let markup: PDFMarkup
    @State private var hovering = false

    var body: some View {
        HStack(alignment: .top, spacing: 8) {
            RoundedRectangle(cornerRadius: 2).fill(mark.color).frame(width: 4)
            VStack(alignment: .leading, spacing: 4) {
                Text(mark.comment)
                    .font(.callout)
                    .textSelection(.enabled)
                    .fixedSize(horizontal: false, vertical: true)
                if !mark.quote.isEmpty {
                    Text("“\(mark.quote)”")
                        .font(.caption).foregroundStyle(.secondary).lineLimit(2)
                }
                if hovering {
                    HStack(spacing: 10) {
                        Button("Edit") { markup.beginEditing(mark) }
                        Button("Delete", role: .destructive) { markup.remove(mark) }
                    }
                    .buttonStyle(.link)
                    .font(.caption)
                }
            }
            Spacer(minLength: 0)
        }
        .padding(8)
        .background(RoundedRectangle(cornerRadius: 6).fill(Color(nsColor: .textBackgroundColor)))
        .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(mark.color.opacity(hovering ? 0.9 : 0.45), lineWidth: hovering ? 1.5 : 1))
        .shadow(color: .black.opacity(0.08), radius: 2, y: 1)
        .onHover { hovering = $0 }
        .onTapGesture(count: 2) { markup.beginEditing(mark) }
        .help("Double-click to edit")
    }
}

/// Where a card wants to sit (its comment's y in the PDF view).
private struct AnchorY: LayoutValueKey { static let defaultValue: CGFloat = 0 }

/// Places cards at their anchor's height, top to bottom, pushing each one below the previous card
/// when they'd overlap (like Word's comment balloons).
private struct MarginLayout: Layout {
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        CGSize(width: proposal.width ?? 260, height: proposal.height ?? 0)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let width = bounds.width
        var nextTop = -CGFloat.infinity
        let ordered = subviews.sorted { $0[AnchorY.self] < $1[AnchorY.self] }
        for sub in ordered {
            let size = sub.sizeThatFits(ProposedViewSize(width: width, height: nil))
            let y = max(sub[AnchorY.self] - 4, nextTop)
            sub.place(at: CGPoint(x: bounds.minX, y: bounds.minY + y), anchor: .topLeading,
                      proposal: ProposedViewSize(width: width, height: size.height))
            nextTop = y + size.height + 8
        }
    }
}

/// Side panel listing the PDF's highlights, underlines and comments. Click one to jump to it.
struct NotesPanel: View {
    let markup: PDFMarkup

    var body: some View {
        Group {
            if markup.marks.isEmpty {
                ContentUnavailableView("No highlights yet", systemImage: "highlighter",
                                       description: Text("Select text in the PDF, then use Highlight, Underline or Comment in the toolbar or the right-click menu."))
            } else {
                List(markup.marks) { mark in
                    HStack(alignment: .top, spacing: 8) {
                        RoundedRectangle(cornerRadius: 2).fill(mark.color).frame(width: 4)
                        VStack(alignment: .leading, spacing: 4) {
                            HStack {
                                Text("\(mark.kind.rawValue) · page \(mark.pageIndex + 1)")
                                    .font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                                Spacer()
                                Menu {
                                    Button(mark.comment.isEmpty ? "Add Comment…" : "Edit Comment…") { markup.beginEditing(mark) }
                                    Button("Remove", role: .destructive) { markup.remove(mark) }
                                } label: { Image(systemName: "ellipsis.circle") }
                                .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
                            }
                            if !mark.quote.isEmpty {
                                Text(mark.quote).font(.callout).lineLimit(4)
                            }
                            if !mark.comment.isEmpty {
                                Label(mark.comment, systemImage: "text.bubble.fill")
                                    .font(.callout).foregroundStyle(.blue)
                            }
                        }
                    }
                    .padding(.vertical, 4)
                    .contentShape(Rectangle())
                    .onTapGesture { markup.go(to: mark) }
                }
            }
        }
        .frame(minWidth: 240)
    }
}


/// An extra pane with the same PDF (same document, so highlights and comments show in every pane), with
/// its own page and zoom. Opens at the page the main pane is on.
struct PDFCopyPane: View {
    let markup: PDFMarkup
    let number: Int
    let onClose: () -> Void

    var body: some View {
        // No header bar, so the copy lines up with the main pane; a small close button floats in the
        // corner while the pointer is over the pane.
        PDFCopyView(document: markup.document, startPage: markup.view?.currentPage, marksVersion: markup.marksVersion)
            .overlay(alignment: .topTrailing) {
                if hovering {
                    Button(action: onClose) {
                        Image(systemName: "xmark").font(.system(size: 11, weight: .semibold))
                            .frame(width: 22, height: 22)
                            .background(.regularMaterial, in: Circle())
                    }
                    .buttonStyle(.plain)
                    .padding(8)
                    .help("Close this PDF pane")
                }
            }
            .onHover { hovering = $0 }
    }

    @State private var hovering = false
}

private struct PDFCopyView: NSViewRepresentable {
    let document: PDFDocument?
    let startPage: PDFPage?
    let marksVersion: Int

    func makeNSView(context: Context) -> MarkupPDFView {
        let view = MarkupPDFView()
        view.autoScales = true
        view.displayMode = .singlePageContinuous
        view.displaysPageBreaks = true
        view.document = document
        if let startPage {
            DispatchQueue.main.async { view.go(to: startPage) }
        }
        return view
    }

    func updateNSView(_ view: MarkupPDFView, context: Context) {
        if view.document !== document { view.document = document }
        _ = marksVersion
        view.documentView?.needsDisplay = true   // highlights added in another pane
    }
}


/// How the main PDF pane shows the paper (toolbar, remembered).
enum PDFViewMode: String, CaseIterable, Identifiable {
    case page, column
    static let key = "pdfViewMode"
    var id: String { rawValue }
}
