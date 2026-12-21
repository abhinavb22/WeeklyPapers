#if os(macOS)
import SwiftUI
import PDFKit
import AppKit

/// Where a PDF copy was when it was popped out, so its window opens at the same place and zoom.
struct PDFCopyState {
    var destination: PDFDestination?
    /// nil = fitted to the page.
    var scale: CGFloat?
    var column = false

    init(_ view: MarkupPDFView) {
        if let d = view.currentDestination, let page = d.page { destination = PDFDestination(page: page, at: d.point) }
        column = view.columnMode
        scale = view.autoScales || view.columnFitted ? nil : view.scaleFactor
    }
}

/// Holds a copy's PDF view, for the buttons drawn around it.
@MainActor final class PDFCopyRef { weak var view: MarkupPDFView? }

/// A reader's PDF copies that were moved to windows of their own. They share the reader's document and
/// markup (which saves through the reader's main PDF view), so they close with the reader's window.
@MainActor
final class PDFPopOuts {
    private struct Item { let window: NSWindow; let ref: PDFCopyRef }
    private var items: [Item] = []
    private var observers: [NSObjectProtocol] = []
    private weak var markup: PDFMarkup?

    func open(markup: PDFMarkup, state: PDFCopyState?, title: String, size: CGSize) {
        self.markup = markup
        observe()
        let ref = PDFCopyRef()
        let host = NSHostingController(rootView: PDFPopOutView(markup: markup, ref: ref, state: state, title: title))
        host.sceneBridgingOptions = [.toolbars, .title]
        host.sizingOptions = [.minSize]
        let window = NSWindow(contentViewController: host)
        window.title = title
        window.styleMask = [.titled, .closable, .miniaturizable, .resizable]
        window.isReleasedWhenClosed = false
        window.isRestorable = false
        window.tabbingMode = .disallowed
        window.collectionBehavior.insert(.fullScreenPrimary)
        place(window, beside: markup.view?.window, size: size)
        items.append(Item(window: window, ref: ref))
        window.makeKeyAndOrderFront(nil)
    }

    /// On another display when there is one, otherwise beside the reader (over its edge if there's no room).
    private func place(_ w: NSWindow, beside reader: NSWindow?, size: CGSize) {
        let screen = reader?.screen ?? NSScreen.main
        let step = CGFloat(items.count) * 28   // several copies don't cover each other exactly
        if let area = NSScreen.screens.first(where: { $0 != screen })?.visibleFrame {
            let width = min(900, area.width - 80), height = area.height - 80
            w.setFrame(NSRect(x: area.midX - width / 2 + step, y: area.minY + 40 - step, width: width, height: height), display: true)
        } else if let area = screen?.visibleFrame {
            let width = min(max(size.width, 560), area.width), height = min(max(size.height + 60, 600), area.height)
            let x = min((reader?.frame.maxX ?? area.midX) + 12, area.maxX - width) - step
            let y = min((reader?.frame.maxY ?? area.maxY) - height, area.maxY - height) - step
            w.setFrame(NSRect(x: max(x, area.minX), y: max(y, area.minY), width: width, height: height), display: true)
        }
    }

    private func observe() {
        guard observers.isEmpty else { return }
        let center = NotificationCenter.default
        observers = [
            center.addObserver(forName: NSWindow.didBecomeKeyNotification, object: nil, queue: .main) { [weak self] note in
                guard let window = note.object as? NSWindow else { return }
                MainActor.assumeIsolated { self?.becameKey(window) }
            },
            center.addObserver(forName: NSWindow.willCloseNotification, object: nil, queue: .main) { [weak self] note in
                guard let window = note.object as? NSWindow else { return }
                MainActor.assumeIsolated { self?.willClose(window) }
            },
        ]
    }

    /// The tools act on the window in front: a popped-out copy, or back in the reader its own pane.
    private func becameKey(_ window: NSWindow) {
        guard let markup else { return }
        if let item = items.first(where: { $0.window === window }) {
            if let view = item.ref.view { markup.focus(copy: view) }
        } else if window === markup.view?.window, let copy = markup.focusedCopy, copy.window !== window {
            markup.focus(copy: nil)
        }
    }

    private func willClose(_ window: NSWindow) {
        if let i = items.firstIndex(where: { $0.window === window }) {
            if let markup, markup.focusedCopy === items[i].ref.view { markup.focus(copy: nil) }
            items.remove(at: i)
        } else if window === markup?.view?.window {
            for item in items { item.window.close() }
        }
    }

    deinit { for o in observers { NotificationCenter.default.removeObserver(o) } }
}

/// The popped-out window: the PDF with the reader's main tools.
private struct PDFPopOutView: View {
    @Bindable var markup: PDFMarkup
    let ref: PDFCopyRef
    let state: PDFCopyState?
    let title: String
    @State private var column: Bool

    init(markup: PDFMarkup, ref: PDFCopyRef, state: PDFCopyState?, title: String) {
        self.markup = markup
        self.ref = ref
        self.state = state
        self.title = title
        _column = State(initialValue: state?.column ?? false)
    }

    var body: some View {
        PDFCopyView(markup: markup, document: markup.document, startPage: nil, marksVersion: markup.marksVersion, ref: ref, state: state)
            .frame(minWidth: 380, minHeight: 320)
            .overlay(alignment: .top) {
                if let hint = markup.hint {
                    Text(hint).font(.callout).padding(.horizontal, 12).padding(.vertical, 6)
                        .background(.regularMaterial, in: Capsule()).padding(8)
                }
            }
            .modifier(CommentAlert(markup: markup) { markup.commentView != nil && markup.commentView === ref.view })
            .navigationTitle(title)
            .toolbar {
                ToolbarItemGroup(placement: .primaryAction) {
                    tool(.highlight, "Highlight", MarkIcon.highlight, key: "h", help: "Highlight (⌃⌘H)")
                    tool(.underline, "Underline", MarkIcon.underline, key: "u", help: "Underline (⌃⌘U)")
                    Toggle(isOn: Binding(get: { markup.activeTool == .erase }, set: { _ in markup.toolTapped(.erase) })) {
                        Label("Erase", systemImage: "eraser")
                    }
                    .keyboardShortcut("e", modifiers: [.command, .control])
                    .help("Erase (⌃⌘E)")
                    Button { markup.beginComment() } label: { Label("Comment", systemImage: "text.bubble") }
                        .keyboardShortcut("m", modifiers: [.command, .control])
                        .help("Comment (⌃⌘M)")
                }
                ToolbarItemGroup(placement: .primaryAction) {
                    Button {
                        column.toggle()
                        ref.view?.columnMode = column
                    } label: {
                        Label { Text(column ? "Page view" : "Column view") }
                            icon: { Image(platformImage: column ? ViewModeIcon.column : ViewModeIcon.page) }
                    }
                    .help(column ? "Page view" : "Column view")
                    ControlGroup {
                        Button { ref.view?.zoom(by: 1 / 1.2) } label: { Label("Zoom Out", systemImage: "minus.magnifyingglass") }
                            .keyboardShortcut("-", modifiers: .command)
                            .help("Zoom out (⌘−)")
                        Button { ref.view?.fitWidth() } label: { Text("Fit") }
                            .keyboardShortcut("0", modifiers: .command)
                            .help(column ? "Fit column (⌘0)" : "Fit page (⌘0)")
                        Button { ref.view?.zoom(by: 1.2) } label: { Label("Zoom In", systemImage: "plus.magnifyingglass") }
                            .keyboardShortcut("=", modifiers: .command)
                            .help("Zoom in (⌘+)")
                    }
                }
            }
    }

    private func tool(_ kind: PDFMarkup.Kind, _ name: String, _ icon: PlatformImage, key: KeyEquivalent, help: String) -> some View {
        Toggle(isOn: Binding(get: { markup.activeTool == kind }, set: { _ in markup.toolTapped(kind) })) {
            Label { Text(name) } icon: { Image(platformImage: icon) }
        }
        .keyboardShortcut(key, modifiers: [.command, .control])
        .help(help)
    }
}
#endif
