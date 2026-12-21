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

// MARK: - Highlights, underlines, comments

/// Colours offered for highlights and underlines.
enum MarkColor: String, CaseIterable, Identifiable {
    case yellow, green, blue, pink, purple
    var id: String { rawValue }
    var title: String { rawValue.capitalized }
    var nsColor: PlatformColor {
        switch self {
        case .yellow: PlatformColor(red: 1.0, green: 0.86, blue: 0.2, alpha: 1)
        case .green: PlatformColor(red: 0.45, green: 0.86, blue: 0.4, alpha: 1)
        case .blue: PlatformColor(red: 0.45, green: 0.7, blue: 1.0, alpha: 1)
        case .pink: PlatformColor(red: 1.0, green: 0.5, blue: 0.7, alpha: 1)
        case .purple: PlatformColor(red: 0.72, green: 0.55, blue: 1.0, alpha: 1)
        }
    }
    var color: Color { Color(platformColor: nsColor) }

    /// A filled dot as a real coloured image. (Menus draw SF Symbols in one colour, so a tinted
    /// symbol shows up blank there.)
    var swatch: PlatformImage {
        let size = CGSize(width: 14, height: 14)
        let fill = nsColor.cgColor
        let draw: (CGContext) -> Void = { ctx in
            let dot = CGRect(origin: .zero, size: size).insetBy(dx: 1, dy: 1)
            ctx.setFillColor(fill)
            ctx.fillEllipse(in: dot)
            ctx.setStrokeColor(CGColor(gray: 0, alpha: 0.25))
            ctx.setLineWidth(1)
            ctx.strokeEllipse(in: dot)
        }
        #if os(macOS)
        let image = NSImage(size: size, flipped: false) { _ in
            if let ctx = NSGraphicsContext.current?.cgContext { draw(ctx) }
            return true
        }
        image.isTemplate = false
        return image
        #else
        return UIGraphicsImageRenderer(size: size).image { draw($0.cgContext) }.withRenderingMode(.alwaysOriginal)
        #endif
    }
}

/// The toolbar icons for Highlight and Underline: "Ab" under a highlighter shade, and "Ab" with a
/// wavy line under it. Drawn here because SF Symbols has no pair that says "mark this text" at a
/// glance. Template images, so they take the toolbar's own colour in light and dark mode.
enum MarkIcon {
    @MainActor static let highlight = render(shaded: true)
    @MainActor static let underline = render(shaded: false)

    /// Sized so the ink stands as tall as the eraser and undo symbols beside it in the toolbar.
    private static let fontSize: CGFloat = 14

    /// Both icons work out the same canvas and put the letters in the same place, so the two "Ab"s
    /// line up with each other; the canvas reaches as far as whichever icon reaches furthest, which
    /// keeps each of them within about a point of the centre the toolbar lines everything up on.
    /// The layout is written from the top of the canvas down, like a drawing on paper; `y` turns
    /// that into the coordinates the platform draws in.
    private static func render(shaded: Bool) -> PlatformImage {
        let font = PlatformFont.systemFont(ofSize: fontSize, weight: .semibold)
        let text = NSAttributedString(string: "Ab", attributes: [.font: font, .foregroundColor: PlatformColor.black])
        let textSize = text.size()
        let half = font.capHeight / 2                   // half the height of the capital A
        // The wave: how far below the baseline it runs, how far it swings, how thick it is. It sits
        // close under the letters, so this icon takes up much the same space as the shaded one.
        let drop = fontSize * 0.20, amp = fontSize * 0.10, width = fontSize * 0.10
        let pad: CGFloat = 3                            // the shade's reach past the letters
        // How far the ink reaches above and below the middle of the letters, over both icons.
        let rise = max(half + pad, half + fontSize * 0.04)   // the b overshoots the capital A
        let fall = max(half + pad, half + drop + amp + width / 2)
        let size = CGSize(width: (textSize.width + 4).rounded(), height: (rise + fall).rounded())
        let middle = rise + (size.height - rise - fall) / 2  // the letters' centre, from the top
        let baseline = middle + half
        let left = ((size.width - textSize.width) / 2).rounded()

        let draw: (CGContext) -> Void = { ctx in
            #if os(macOS)
            func y(_ fromTop: CGFloat) -> CGFloat { size.height - fromTop }
            text.draw(at: CGPoint(x: left, y: y(baseline) + font.descender))
            #else
            func y(_ fromTop: CGFloat) -> CGFloat { fromTop }
            text.draw(at: CGPoint(x: left, y: baseline - font.ascender))   // UIKit: the text box's top left
            #endif
            let x0 = left - 1.5, x1 = left + textSize.width + 0.5
            if shaded {
                // A highlighter stroke laid over the letters.
                let top = y(middle - half - pad), bottom = y(middle + half + pad)
                ctx.setFillColor(CGColor(gray: 0, alpha: 0.42))
                ctx.addPath(CGPath(roundedRect: CGRect(x: x0, y: min(top, bottom), width: x1 - x0, height: abs(top - bottom)),
                                   cornerWidth: 3, cornerHeight: 3, transform: nil))
                ctx.fillPath()
            } else {
                // A wavy line: four half-waves under the letters.
                let mid = y(baseline + drop), step = (x1 - x0) / 4
                ctx.setStrokeColor(CGColor(gray: 0, alpha: 1))
                ctx.setLineWidth(width)
                ctx.setLineCap(.round)
                ctx.move(to: CGPoint(x: x0, y: mid))
                for i in 0..<4 {
                    let sx = x0 + CGFloat(i) * step
                    ctx.addQuadCurve(to: CGPoint(x: sx + step, y: mid),
                                     control: CGPoint(x: sx + step / 2, y: mid + (i % 2 == 0 ? amp : -amp)))
                }
                ctx.strokePath()
            }
        }

        #if os(macOS)
        let image = NSImage(size: size, flipped: false) { _ in
            if let ctx = NSGraphicsContext.current?.cgContext { draw(ctx) }
            return true
        }
        image.isTemplate = true
        return image
        #else
        return UIGraphicsImageRenderer(size: size).image { draw($0.cgContext) }
            .withRenderingMode(.alwaysTemplate)
        #endif
    }
}

/// The toolbar icon for the page / column switch: a page with two text columns. Both columns are
/// lit in page view; in column view only the left one is, the column that fills the pane. Drawn
/// here, like MarkIcon, and sized to the same ink height as the symbols beside it.
enum ViewModeIcon {
    @MainActor static let page = render(columnOnly: false)
    @MainActor static let column = render(columnOnly: true)

    private static func render(columnOnly: Bool) -> PlatformImage {
        let size = CGSize(width: 17.5, height: 20)
        let pageSize = CGSize(width: 15.5, height: 18)
        let stroke: CGFloat = 1.5

        let draw: (CGContext) -> Void = { ctx in
            let origin = CGPoint(x: ((size.width - pageSize.width) / 2).rounded(),
                                 y: ((size.height - pageSize.height) / 2).rounded())
            // The page itself. Stroked on the inside, so the ink keeps to `pageSize`.
            let page = CGRect(origin: origin, size: pageSize).insetBy(dx: stroke / 2, dy: stroke / 2)
            ctx.setStrokeColor(CGColor(gray: 0, alpha: 1))
            ctx.setLineWidth(stroke)
            ctx.addPath(CGPath(roundedRect: page, cornerWidth: 2.4, cornerHeight: 2.4, transform: nil))
            ctx.strokePath()
            // Its two columns of text. The one the pane would show is solid, the other faint.
            let area = page.insetBy(dx: 2.3, dy: 2.6)
            let gutter: CGFloat = 1.6, columnWidth = (area.width - gutter) / 2
            for (i, x) in [area.minX, area.maxX - columnWidth].enumerated() {
                ctx.setFillColor(CGColor(gray: 0, alpha: !columnOnly || i == 0 ? 1 : 0.25))
                ctx.addPath(CGPath(roundedRect: CGRect(x: x, y: area.minY, width: columnWidth, height: area.height),
                                   cornerWidth: 0.8, cornerHeight: 0.8, transform: nil))
                ctx.fillPath()
            }
        }

        #if os(macOS)
        let image = NSImage(size: size, flipped: false) { _ in
            if let ctx = NSGraphicsContext.current?.cgContext { draw(ctx) }
            return true
        }
        image.isTemplate = true
        return image
        #else
        return UIGraphicsImageRenderer(size: size).image { draw($0.cgContext) }
            .withRenderingMode(.alwaysTemplate)
        #endif
    }
}

/// The markups in the open PDF and the actions on them. Each highlight/underline is one PDF
/// annotation per line, tied together by a shared name ("wp-<id>-<n>"); a comment is the text of a
/// highlight (shown on hover, in the Notes panel, and in Preview/Acrobat). Changes are written back
/// into the PDF file shortly after they're made.
@Observable @MainActor
final class PDFMarkup {
    enum Kind: String { case highlight = "Highlight", underline = "Underline", note = "Note", drawing = "Drawing", other = "Markup", erase = "Erase" }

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
    /// The active pane is in column view (for the toolbar's Page / Column buttons).
    var columnActive = false

    var pdfView: MarkupPDFView? { view as? MarkupPDFView }

    /// The extra PDF pane last used (clicked, pinched or scrolled), if any.
    @ObservationIgnored weak var focusedCopy: MarkupPDFView?
    /// The pane the toolbar acts on: the extra pane last used, else the main one. Highlight,
    /// underline, erase, comment, find, page/column view and zoom all go to this pane.
    var activeView: MarkupPDFView? { focusedCopy ?? pdfView }
    /// Bumped whenever the active pane changes, so views can follow it (Find re-points at it).
    var focusVersion = 0

    /// A pane was used: from now on the toolbar acts on it (nil = the main pane).
    func focus(copy: MarkupPDFView?) {
        guard focusedCopy !== copy else { return }
        focusedCopy = copy
        focusVersion += 1
        zoomChanged()
    }

    func zoomChanged() {
        guard let view = activeView else { return }
        if abs(view.scaleFactor - zoom) > 0.001 { zoom = view.scaleFactor }
        if view.autoScales != fitting { fitting = view.autoScales }
        if view.columnFitted != columnFitted { columnFitted = view.columnFitted }
        if view.columnMode != columnActive { columnActive = view.columnMode }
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
    /// The PDF view the comment was started in, so the alert opens in that window.
    @ObservationIgnored weak var commentView: MarkupPDFView?
    var commentDraft = ""
    var saveError: String?
    var color: MarkColor = MarkColor(rawValue: UserDefaults.standard.string(forKey: "markColor") ?? "") ?? .yellow {
        didSet { UserDefaults.standard.set(color.rawValue, forKey: "markColor") }
    }

    func attach(view: PDFView, url: URL) {
        self.view = view
        self.url = url
        document = view.document
        focus(copy: nil)   // another PDF: the tools go back to the main pane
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
            #if os(macOS)
            result[mark.id] = view.isFlipped ? r.minY : view.bounds.height - r.maxY
            #else
            result[mark.id] = r.minY   // UIKit: top-left origin
            #endif
        }
        if result != anchors { anchors = result }
    }

    func selectionChanged() {
        hasSelection = selectionNow() != nil
    }

    /// The text selected in the PDF right now, read straight from the view.
    private func selectionNow() -> PDFSelection? {
        guard let sel = activeView?.currentSelection,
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
        commentView = activeView
        commentTarget = .new(sel)
    }

    func beginEditing(_ mark: Mark) {
        commentDraft = mark.comment
        commentView = activeView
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
        guard let view = activeView, let sel = selection ?? selectionNow() else { needSelection(); return }
        let group = "wp-" + UUID().uuidString.prefix(8).lowercased()
        var n = 0
        var created: [(PDFAnnotation, PDFPage)] = []
        for line in sel.selectionsByLine() {
            for page in line.pages {
                let b = line.bounds(for: page)
                guard b.width > 1, b.height > 1 else { continue }
                let a = PDFAnnotation(bounds: b, forType: kind == .underline ? .underline : .highlight, withProperties: nil)
                a.color = kind == .underline ? color.nsColor : color.nsColor.withAlphaComponent(0.55)
                a.userName = "Weekly Papers"   // not the account owner's name
                // Corners relative to the annotation's origin: top-left, top-right, bottom-left, bottom-right.
                let corners = [CGPoint(x: 0, y: b.height), CGPoint(x: b.width, y: b.height), CGPoint(x: 0, y: 0), CGPoint(x: b.width, y: 0)]
                #if os(macOS)
                a.quadrilateralPoints = corners.map { NSValue(point: $0) }
                #else
                a.quadrilateralPoints = corners.map { NSValue(cgPoint: $0) }
                #endif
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
        activeView?.clearSelection()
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

    private var undoManager: UndoManager? { activeView?.undoManager ?? view?.undoManager }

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

    /// Pencil ink on a page replaced by a new set (one undo step).
    func replaceInk(on page: PDFPage, old: [PDFAnnotation], new: [PDFAnnotation]) {
        guard !old.isEmpty || !new.isEmpty else { return }
        for a in old { page.removeAnnotation(a) }
        for a in new { page.addAnnotation(a) }
        undoManager?.registerUndo(withTarget: self) { m in
            MainActor.assumeIsolated { m.replaceInk(on: page, old: new, new: old) }
        }
        undoManager?.setActionName("Drawing")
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
                guard ["Highlight", "Underline", "StrikeOut", "Squiggly", "Text", "Ink"].contains(type) else { continue }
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
                let kind: Kind = key.hasPrefix("wp-ink") ? .drawing : type == "Highlight" ? .highlight : type == "Underline" ? .underline : type == "Text" ? .note
                    : type == "Ink" ? .drawing : .other
                let quote = kind == .note || kind == .drawing ? "" : anns.compactMap { page.selection(for: $0.bounds)?.string }
                    .joined(separator: " ").replacingOccurrences(of: "\n", with: " ")
                result.append(Mark(id: "\(i)-\(key)", kind: kind, color: Color(platformColor: first.color.withAlphaComponent(1)),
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
        #if os(macOS)
        // A mark made in one pane shows in the others (they share the document).
        view?.documentView?.needsDisplay = true
        #endif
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
        guard dirty, let url, let doc = view?.document else { return }
        // Pencil mode hides a page's saved drawing while it's being edited; never save it hidden.
        var hidden: [PDFAnnotation] = []
        for i in 0..<doc.pageCount {
            for a in doc.page(at: i)?.annotations ?? [] where !a.shouldDisplay
                && ((a.value(forAnnotationKey: .name) as? String) ?? "").hasPrefix("wp-ink") {
                a.shouldDisplay = true
                hidden.append(a)
            }
        }
        let data = doc.dataRepresentation()
        for a in hidden { a.shouldDisplay = false }
        guard let data else { return }
        dirty = false
        Self.writeQueue.async {
            do {
                try Coordinated.write(data, to: url)
                DispatchQueue.main.async { [weak self] in self?.saveError = nil }
            } catch {
                let message = "Couldn't save your highlights into the PDF: \(error.localizedDescription)"
                DispatchQueue.main.async { [weak self] in self?.saveError = message; self?.dirty = true }
            }
        }
    }

#if os(macOS)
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
    #endif

    /// Waits until every save started so far is on disk (before copying the file somewhere).
    func flush() async {
        saveNow()
        await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
            Self.writeQueue.async { done.resume() }
        }
    }

    private static let writeQueue = DispatchQueue(label: "WeeklyPapers.pdf-markup-save", qos: .userInitiated)
}

/// The one pane for a PDF's marks, beside the PDF: comments in the margin next to their text,
/// or a list of every highlight, underline, comment and drawing (click one to jump to it).
struct MarksPane: View {
    let markup: PDFMarkup
    @AppStorage("marksPaneStyle") private var style = Style.margin

    enum Style: String { case margin, list }

    var body: some View {
        VStack(spacing: 0) {
            Picker("Show", selection: $style) {
                Text("Comments (\(markup.comments.count))").tag(Style.margin)
                Text("All Marks (\(markup.marks.count))").tag(Style.list)
            }
            .pickerStyle(.segmented)
            .labelsHidden()
            .padding(8)
            .help("Comments or all marks")
            Divider()
            switch style {
            case .margin: CommentsPane(markup: markup)
            case .list: NotesPanel(markup: markup)
            }
        }
    }
}

/// Word-style comments pane: each comment as a card beside the PDF, lined up with its highlighted
/// text and following it while you scroll. Cards that would overlap are pushed down.
struct CommentsPane: View {
    let markup: PDFMarkup

    var body: some View {
        let visible = markup.comments.filter { markup.anchors[$0.id] != nil }
        ZStack(alignment: .topLeading) {
            Color(platformColor: .appBackground)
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
                if hovering || !Platform.isMac {
                    HStack(spacing: 10) {
                        Button("Edit") { markup.beginEditing(mark) }
                        Button("Delete", role: .destructive) { markup.remove(mark) }
                    }
                    .linkButton()
                    .font(.caption)
                }
            }
            Spacer(minLength: 0)
        }
        .padding(8)
        .background(RoundedRectangle(cornerRadius: 6).fill(Color(platformColor: .cardBackground)))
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
                                .borderlessMenu().menuIndicator(.hidden).fixedSize()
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
    }
}

/// How the main PDF pane shows the paper (toolbar, remembered).
enum PDFViewMode: String, CaseIterable, Identifiable {
    case page, column
    static let key = "pdfViewMode"
    var id: String { rawValue }
}

/// The "Add comment" / "Edit comment" alert. `here` tells whether it belongs to this window (a PDF copy
/// can be in a window of its own).
struct CommentAlert: ViewModifier {
    @Bindable var markup: PDFMarkup
    let here: () -> Bool

    private var title: String {
        if case .existing(let m) = markup.commentTarget, !m.comment.isEmpty { return "Edit comment" }
        return "Add comment"
    }

    func body(content: Content) -> some View {
        content.alert(title, isPresented: Binding(get: { markup.commentTarget != nil && here() }, set: { if !$0 { markup.commentTarget = nil } })) {
            TextField("Comment", text: $markup.commentDraft, axis: .vertical)
            Button("Save") { markup.finishComment() }
            Button("Cancel", role: .cancel) { markup.commentTarget = nil }
        } message: {
            Text("Saved in the PDF as a note on the highlighted text. Hover over the highlight to read it.")
        }
    }
}
