import SwiftUI
#if os(macOS)
import AppKit
#else
import UIKit
#endif

/// Notes that can leave the reader: "Detach" opens the note in its own window (on another display if there
/// is one); dragging that window back onto its paper's reader window, or closing it, puts it back.
@Observable @MainActor
final class NotesDocking {
    static let shared = NotesDocking()

    /// Papers whose notes are in their own window.
    var detached: Set<String> = []
    /// The reader currently showing "Release to put the notes back".
    var hoverTarget: String?
    /// A put-back that waits for the detached editor to save first.
    var pendingDock: String?

    /// Each open reader's PDF markup (for the quote button in a detached note) and window.
    @ObservationIgnored var markups: [String: PDFMarkup] = [:]
    #if os(macOS)
    @ObservationIgnored private var readers: [String: Weak] = [:]
    private final class Weak { weak var window: NSWindow?; init(_ w: NSWindow) { window = w } }

    func registerReader(_ window: NSWindow, paperID: String) { readers[paperID] = Weak(window) }
    func readerWindow(for paperID: String) -> NSWindow? {
        guard let w = readers[paperID]?.window, w.isVisible else { return nil }
        return w
    }
    #endif

    /// Put the notes back: the detached editor saves, then calls `completeDock`.
    func requestDock(_ paperID: String) {
        guard detached.contains(paperID) else { return }
        pendingDock = paperID
    }
    func completeDock(_ paperID: String) {
        detached.remove(paperID)
        if pendingDock == paperID { pendingDock = nil }
    }
}

#if os(macOS)
/// The detached notes window.
struct DetachedNotesView: View {
    @Environment(Library.self) private var library
    @Environment(\.dismissWindow) private var dismissWindow
    let paperID: String
    @State private var docking = NotesDocking.shared
    @State private var tracker = NotesDragTracker()

    var body: some View {
        Group {
            if let paper = library.paper(id: paperID) {
                ReaderNotesPane(paper: paper, markup: docking.markups[paperID], detached: true)
            } else {
                ContentUnavailableView("Paper not found", systemImage: "doc.questionmark")
            }
        }
        .frame(minWidth: 380, minHeight: 320)
        .navigationTitle("Notes: " + (library.paper(id: paperID)?.title ?? "Paper"))
        .background(WindowAccessor { tracker.attach($0, paperID: paperID) })
        .onAppear { docking.detached.insert(paperID) }   // also when macOS restores the window at launch
        .onChange(of: docking.detached) { _, now in
            if !now.contains(paperID) { dismissWindow() }
        }
        .onDisappear {
            // Closed with the window's close button: the notes go back into the reader (after the editor saved).
            DispatchQueue.main.async { docking.completeDock(paperID) }
        }
    }
}

/// Watches the detached window being dragged. When the pointer is released over the paper's reader window
/// (and the drag started outside it), the notes go back into the reader.
@MainActor
final class NotesDragTracker {
    private weak var window: NSWindow?
    private var paperID = ""
    private var observer: NSObjectProtocol?
    private var timer: Timer?
    private var startedOutside = false
    private var placed = false

    func attach(_ w: NSWindow, paperID: String) {
        guard w !== window else { return }
        window = w
        self.paperID = paperID
        if let observer { NotificationCenter.default.removeObserver(observer) }
        observer = NotificationCenter.default.addObserver(forName: NSWindow.willMoveNotification, object: w, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.dragStarted() }
        }
        if !placed { placed = true; place(w) }
    }

    /// First opening: on another display when there is one, otherwise beside the reader.
    private func place(_ w: NSWindow) {
        guard let reader = NotesDocking.shared.readerWindow(for: paperID) else { return }
        let readerScreen = reader.screen ?? NSScreen.main
        if let other = NSScreen.screens.first(where: { $0 != readerScreen }) {
            let area = other.visibleFrame
            let size = NSSize(width: min(720, area.width - 80), height: min(900, area.height - 80))
            w.setFrame(NSRect(x: area.midX - size.width / 2, y: area.midY - size.height / 2, width: size.width, height: size.height), display: true)
        } else if let area = readerScreen?.visibleFrame {
            let width = min(560, area.width / 2)
            var x = reader.frame.maxX + 12
            if x + width > area.maxX { x = area.maxX - width }
            w.setFrame(NSRect(x: x, y: reader.frame.minY, width: width, height: reader.frame.height), display: true)
        }
    }

    private func overReader() -> Bool {
        guard let reader = NotesDocking.shared.readerWindow(for: paperID) else { return false }
        return reader.frame.contains(NSEvent.mouseLocation)
    }

    private func dragStarted() {
        guard timer == nil, NSEvent.pressedMouseButtons & 1 != 0 else { return }
        startedOutside = !overReader()
        let t = Timer(timeInterval: 1 / 30, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.tick() }
        }
        RunLoop.main.add(t, forMode: .common)
        timer = t
    }

    private func tick() {
        let docking = NotesDocking.shared
        let over = startedOutside && overReader()
        if NSEvent.pressedMouseButtons & 1 == 0 {
            timer?.invalidate()
            timer = nil
            docking.hoverTarget = nil
            if over {
                docking.requestDock(paperID)
                docking.readerWindow(for: paperID)?.makeKeyAndOrderFront(nil)
            }
        } else {
            let target = over ? paperID : nil
            if docking.hoverTarget != target { docking.hoverTarget = target }
        }
    }
}

/// Hands the hosting NSWindow to SwiftUI code.
struct WindowAccessor: NSViewRepresentable {
    let onWindow: (NSWindow) -> Void

    func makeNSView(context: Context) -> NSView { Probe(onWindow: onWindow) }
    func updateNSView(_ nsView: NSView, context: Context) {
        if let w = nsView.window { onWindow(w) }
    }

    private final class Probe: NSView {
        let onWindow: (NSWindow) -> Void
        init(onWindow: @escaping (NSWindow) -> Void) { self.onWindow = onWindow; super.init(frame: .zero) }
        required init?(coder: NSCoder) { fatalError() }
        override func viewDidMoveToWindow() {
            super.viewDidMoveToWindow()
            if let window { DispatchQueue.main.async { self.onWindow(window) } }
        }
    }
}

#endif

/// Shown over the reader while a detached note is dragged onto it.
struct NotesDropHint: View {
    var body: some View {
        RoundedRectangle(cornerRadius: 12)
            .strokeBorder(Color.accentColor, lineWidth: 3)
            .background(RoundedRectangle(cornerRadius: 12).fill(Color.accentColor.opacity(0.08)))
            .overlay {
                Label("Release to put the notes back", systemImage: "arrow.down.left.square")
                    .font(.headline)
                    .padding(.horizontal, 16).padding(.vertical, 10)
                    .background(.regularMaterial, in: Capsule())
            }
            .padding(6)
            .allowsHitTesting(false)
    }
}
