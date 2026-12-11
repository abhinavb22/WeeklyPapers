import SwiftUI
import WebKit
import PDFKit

#if os(iOS)
import UIKit
import PencilKit

struct WebViewContainer: UIViewRepresentable {
    let store: WebViewStore
    func makeUIView(context: Context) -> WKWebView { store.webView }
    func updateUIView(_ view: WKWebView, context: Context) {}
}

/// iPad: the PDF with highlights, underlines and comments (the same `PDFMarkup` as the Mac), plus
/// writing on the pages with the Apple Pencil (`PDFInk`). Remembers the last page per paper.
struct PDFKitView: UIViewRepresentable {
    let url: URL
    let paperID: String
    let markup: PDFMarkup
    /// Pencil mode: draw on the pages (text selection is off meanwhile).
    var drawing = false

    func makeUIView(context: Context) -> MarkupPDFView {
        let view = MarkupPDFView()
        view.autoScales = true
        view.displayMode = .singlePageContinuous
        view.displaysPageBreaks = true
        view.markup = markup
        view.ink.markup = markup
        view.pageOverlayViewProvider = view.ink   // must be set before the document
        context.coordinator.attach(view)
        load(into: view, context: context)
        return view
    }

    func updateUIView(_ view: MarkupPDFView, context: Context) {
        if context.coordinator.loadedURL != url {
            view.ink.setDrawing(false)
            markup.saveNow()
            load(into: view, context: context)
        }
        if view.ink.isDrawing != drawing { view.ink.setDrawing(drawing) }
    }

    static func dismantleUIView(_ view: MarkupPDFView, coordinator: Coordinator) {
        view.ink.setDrawing(false)
        view.markup?.saveNow()
    }

    private func load(into view: MarkupPDFView, context: Context) {
        context.coordinator.loadedURL = url
        let doc = (try? Data(contentsOf: url, options: .alwaysMapped)).flatMap { PDFDocument(data: $0) }
        view.document = doc
        markup.attach(view: view, url: url)
        let saved = UserDefaults.standard.integer(forKey: "lastPage.\(paperID)")
        if let doc, let p = doc.page(at: saved > 0 && saved < doc.pageCount ? saved : 0) {
            DispatchQueue.main.async { view.go(to: p) }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { if view.currentPage == p { view.go(to: p) } }
        }
    }

    func makeCoordinator() -> Coordinator { Coordinator(paperID: paperID, markup: markup) }

    final class Coordinator: NSObject {
        let paperID: String
        let markup: PDFMarkup
        var loadedURL: URL?
        private var selectionTask: Task<Void, Never>?
        init(paperID: String, markup: PDFMarkup) { self.paperID = paperID; self.markup = markup }

        func attach(_ view: PDFView) {
            let nc = NotificationCenter.default
            nc.addObserver(self, selector: #selector(pageChanged(_:)), name: .PDFViewPageChanged, object: view)
            nc.addObserver(self, selector: #selector(selectionChanged(_:)), name: .PDFViewSelectionChanged, object: view)
            nc.addObserver(self, selector: #selector(geometryChanged(_:)), name: .PDFViewScaleChanged, object: view)
            nc.addObserver(self, selector: #selector(geometryChanged(_:)), name: .PDFViewVisiblePagesChanged, object: view)
            // PDFView scrolls inside its own UIScrollView: follow it for the comment cards.
            DispatchQueue.main.async { [weak self, weak view] in
                guard let self, let scroll = view?.firstSubview(of: UIScrollView.self) else { return }
                scroll.addObserver(self, forKeyPath: "contentOffset", options: [.new], context: nil)
                self.observed = scroll
            }
        }

        private weak var observed: UIScrollView?
        deinit { observed?.removeObserver(self, forKeyPath: "contentOffset") }

        override func observeValue(forKeyPath keyPath: String?, of object: Any?, change: [NSKeyValueChangeKey: Any]?, context: UnsafeMutableRawPointer?) {
            DispatchQueue.main.async { [weak self] in
                MainActor.assumeIsolated { self?.markup.updateAnchors() }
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

        /// With Highlight or Underline on, a selection is marked once it stops changing (no mouse-up on iPad).
        @MainActor @objc func selectionChanged(_ note: Notification) {
            markup.selectionChanged()
            selectionTask?.cancel()
            guard markup.activeTool != nil, markup.hasSelection else { return }
            selectionTask = Task { [weak self] in
                try? await Task.sleep(for: .seconds(0.8))
                guard !Task.isCancelled else { return }
                self?.markup.selectionFinished()
            }
        }
    }
}

/// PDFView with zoom helpers (the same calls as the Mac's), Highlight / Underline / Comment in the
/// selection's edit menu, tap-to-erase, and the Pencil overlay.
final class MarkupPDFView: PDFView {
    weak var markup: PDFMarkup?
    let ink = PDFInk()

    static let minZoom: CGFloat = 0.25, maxZoom: CGFloat = 6
    /// Column view is Mac-only for now; kept so shared code can ask.
    var columnMode: Bool { get { false } set {} }
    var columnFitted: Bool { false }
    func clearColumnCache() {}
    func fitColumn() {}

    override init(frame: CGRect) {
        super.init(frame: frame)
        let tap = UITapGestureRecognizer(target: self, action: #selector(tapped(_:)))
        tap.cancelsTouchesInView = false
        addGestureRecognizer(tap)
    }
    required init?(coder: NSCoder) { fatalError("not used") }

    func setZoom(_ scale: CGFloat) {
        autoScales = false
        scaleFactor = min(max(scale, Self.minZoom), Self.maxZoom)
    }
    func zoom(by factor: CGFloat) { setZoom(scaleFactor * factor) }
    func fitWidth() { autoScales = true }

    /// Eraser: a tap on a mark removes it.
    @objc private func tapped(_ g: UITapGestureRecognizer) {
        guard markup?.activeTool == .erase else { return }
        let point = g.location(in: self)
        if let page = page(for: point, nearest: false), let hit = page.annotation(at: convert(point, to: page)) {
            _ = markup?.eraseMark(at: hit)
        }
    }

    /// Highlight / Underline / Comment at the top of the selection's menu; Edit / Remove on a mark.
    override func buildMenu(with builder: UIMenuBuilder) {
        super.buildMenu(with: builder)
        guard builder.system == .context, let markup else { return }
        var actions: [UIMenuElement] = []
        if let sel = currentSelection, !(sel.string ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            actions.append(UIAction(title: "Highlight", image: UIImage(systemName: "highlighter")) { _ in markup.highlight() })
            actions.append(UIAction(title: "Underline", image: UIImage(systemName: "underline")) { _ in markup.underline() })
            actions.append(UIAction(title: "Comment", image: UIImage(systemName: "text.bubble")) { _ in markup.beginComment() })
        }
        guard !actions.isEmpty else { return }
        builder.insertChild(UIMenu(options: .displayInline, children: actions), atStartOfMenu: .root)
    }
}

extension UIView {
    /// The first view of a type below this one (PDFView's internal scroll view).
    func firstSubview<T: UIView>(of type: T.Type) -> T? {
        for sub in subviews {
            if let t = sub as? T { return t }
            if let t = sub.firstSubview(of: type) { return t }
        }
        return nil
    }
}
#endif
