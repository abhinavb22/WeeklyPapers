import SwiftUI

#if os(macOS)
import AppKit

// MARK: - Editor

/// An NSTextView that edits Markdown. In live mode it styles the text as you type; click a task box
/// ("- [ ]") to tick it.
struct MarkdownEditor: NSViewRepresentable {
    @Binding var text: String
    let theme: NotesTheme
    let live: Bool
    /// Where pictures are looked up and pasted ones saved (Notes/attachments/).
    var notesFolder: URL? = nil
    /// Lets the Notes header insert text (a table, a picture) at the cursor.
    var bridge: NotesEditorBridge? = nil

    func makeNSView(context: Context) -> NSScrollView {
        // TextKit 1, so hidden markers can be drawn at zero width.
        let storage = NSTextStorage()
        let layout = NotesLayoutManager()
        storage.addLayoutManager(layout)
        let container = NSTextContainer(size: NSSize(width: 0, height: CGFloat.greatestFiniteMagnitude))
        container.widthTracksTextView = true
        layout.addTextContainer(container)

        let tv = TaskTextView(frame: .zero, textContainer: container)
        tv.isRichText = false
        tv.allowsUndo = true
        tv.isAutomaticQuoteSubstitutionEnabled = false
        tv.isAutomaticDashSubstitutionEnabled = false
        tv.isAutomaticTextReplacementEnabled = false
        tv.isVerticallyResizable = true
        tv.isHorizontallyResizable = false
        // Let the text view grow with the note, so the scroll view has something to scroll.
        tv.minSize = NSSize(width: 0, height: 0)
        tv.maxSize = NSSize(width: CGFloat.greatestFiniteMagnitude, height: CGFloat.greatestFiniteMagnitude)
        tv.autoresizingMask = [.width]
        tv.textContainerInset = NSSize(width: 18, height: 14)
        tv.delegate = context.coordinator
        tv.string = text
        tv.setSelectedRange(NSRange(location: (text as NSString).length, length: 0))
        tv.onToggleTask = { [weak coordinator = context.coordinator] in coordinator?.textDidChangeExternally() }
        tv.notesFolder = notesFolder
        tv.updateDragTypeRegistration()
        bridge?.textView = tv
        tv.postsFrameChangedNotifications = true
        NotificationCenter.default.addObserver(context.coordinator, selector: #selector(Coordinator.frameChanged(_:)),
                                               name: NSView.frameDidChangeNotification, object: tv)

        let scroll = NSScrollView()
        scroll.hasVerticalScroller = true
        scroll.autohidesScrollers = true
        scroll.drawsBackground = true
        scroll.documentView = tv
        context.coordinator.textView = tv
        context.coordinator.apply(theme: theme, live: live, force: true)
        return scroll
    }

    func updateNSView(_ scroll: NSScrollView, context: Context) {
        let c = context.coordinator
        c.parent = self
        guard let tv = c.textView else { return }
        (tv as? TaskTextView)?.notesFolder = notesFolder
        bridge?.textView = tv
        if tv.string != text {
            if bridge?.keepPositionOnce == true {
                // Synced from another window: same place, clamped to the new length.
                bridge?.keepPositionOnce = false
                let sel = tv.selectedRange(), visible = tv.enclosingScrollView?.contentView.bounds.origin
                tv.string = text
                let len = (text as NSString).length
                tv.setSelectedRange(NSRange(location: min(sel.location, len), length: 0))
                if let visible { tv.enclosingScrollView?.contentView.scroll(to: visible) }
            } else {
                // A newly loaded note or an added quote: put the cursor at the end, ready to type.
                tv.string = text
                tv.setSelectedRange(NSRange(location: (text as NSString).length, length: 0))
                tv.scrollRangeToVisible(tv.selectedRange())
            }
            c.apply(theme: theme, live: live, force: true)
        } else {
            c.apply(theme: theme, live: live, force: false)
        }
        scroll.backgroundColor = theme.nsBackground
    }

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    @MainActor final class Coordinator: NSObject, NSTextViewDelegate {
        var parent: MarkdownEditor
        weak var textView: NSTextView?
        private var styledTheme: NotesTheme?
        private var styledLive: Bool?
        private var activeLines = NSRange(location: NSNotFound, length: 0)
        private var styledWidth: CGFloat = 0

        init(_ parent: MarkdownEditor) { self.parent = parent }

        func apply(theme: NotesTheme, live: Bool, force: Bool) {
            guard let tv = textView else { return }
            guard force || theme != styledTheme || live != styledLive else { return }
            styledTheme = theme; styledLive = live
            tv.backgroundColor = theme.nsBackground
            tv.insertionPointColor = theme.nsText
            tv.selectedTextAttributes = [.backgroundColor: theme.nsAccent.withAlphaComponent(0.28)]
            restyle()
        }

        func restyle() {
            guard let tv = textView, let storage = tv.textStorage, let theme = styledTheme else { return }
            activeLines = (tv.string as NSString).lineRange(for: tv.selectedRange())
            styledWidth = tv.frame.width
            let pad = tv.textContainer?.lineFragmentPadding ?? 5
            let width = max(tv.frame.width - tv.textContainerInset.width * 2 - pad * 2, 200)
            let styler = MarkdownStyler(theme: theme, live: styledLive ?? true, notesFolder: parent.notesFolder, contentWidth: width)
            styler.style(storage, activeLines: activeLines)
            tv.typingAttributes = styler.bodyAttributes
        }

        /// Pictures and tables are sized to the pane: restyle when its width changes.
        @objc func frameChanged(_ note: Notification) {
            guard let tv = textView, abs(tv.frame.width - styledWidth) > 2 else { return }
            restyle()
        }

        func textDidChange(_ notification: Notification) {
            guard let tv = textView else { return }
            parent.text = tv.string
            restyle()
            // A picture or table just drawn can push the cursor down: keep it in view.
            tv.scrollRangeToVisible(tv.selectedRange())
        }

        func textDidChangeExternally() {
            guard let tv = textView else { return }
            parent.text = tv.string
            restyle()
        }

        /// Moving to another line shows that line's markers and hides the previous line's.
        func textViewDidChangeSelection(_ notification: Notification) {
            guard styledLive == true, let tv = textView else { return }
            let lines = (tv.string as NSString).lineRange(for: tv.selectedRange())
            if lines != activeLines { restyle() }
        }
    }
}

/// Clicking the box of a "- [ ]" task ticks it (and unticks "- [x]").
final class TaskTextView: NSTextView {
    var onToggleTask: (() -> Void)?
    var notesFolder: URL?

    override func mouseDown(with event: NSEvent) {
        let point = convert(event.locationInWindow, from: nil)
        let index = characterIndexForInsertion(at: point)
        let s = string as NSString
        if index <= s.length {
            let line = s.lineRange(for: NSRange(location: min(index, max(s.length - 1, 0)), length: 0))
            let text = s.substring(with: line)
            if let m = text.range(of: #"^\s*[-*+] \[( |x|X)\]"#, options: .regularExpression) {
                let boxStart = line.location + text.distance(from: text.startIndex, to: m.upperBound) - 3
                if index >= boxStart, index <= boxStart + 3 {
                    let mark = NSRange(location: boxStart + 1, length: 1)
                    let ticked = s.substring(with: mark) != " "
                    if shouldChangeText(in: mark, replacementString: ticked ? " " : "x") {
                        replaceCharacters(in: mark, with: ticked ? " " : "x")
                        didChangeText()
                        onToggleTask?()
                    }
                    return
                }
            }
        }
        super.mouseDown(with: event)
    }
}

extension TaskTextView {
    /// Paste: a copied picture (screenshot, image file) goes into Notes/attachments/ and is embedded.
    override func paste(_ sender: Any?) {
        if insertPictures(from: .general) { return }
        super.paste(sender)
    }

    // A plain-text view turns Paste off when the clipboard has no text; keep it on for pictures.
    override var readablePasteboardTypes: [NSPasteboard.PasteboardType] {
        super.readablePasteboardTypes + [.png, .tiff, .fileURL]
    }

    override func validateUserInterfaceItem(_ item: any NSValidatedUserInterfaceItem) -> Bool {
        if item.action == #selector(paste(_:)), notesFolder != nil, NotesAttachments.hasPicture(.general) { return true }
        return super.validateUserInterfaceItem(item)
    }

    override var acceptableDragTypes: [NSPasteboard.PasteboardType] {
        super.acceptableDragTypes + [.fileURL, .png, .tiff]
    }

    override func dragOperation(for dragInfo: any NSDraggingInfo, type: NSPasteboard.PasteboardType) -> NSDragOperation {
        NotesAttachments.hasPicture(dragInfo.draggingPasteboard) ? .copy : super.dragOperation(for: dragInfo, type: type)
    }

    override func performDragOperation(_ sender: any NSDraggingInfo) -> Bool {
        let pb = sender.draggingPasteboard
        guard NotesAttachments.hasPicture(pb) else { return super.performDragOperation(sender) }
        let index = characterIndexForInsertion(at: convert(sender.draggingLocation, from: nil))
        setSelectedRange(NSRange(location: min(index, (string as NSString).length), length: 0))
        return insertPictures(from: pb)
    }

    func insertPictures(from pb: NSPasteboard) -> Bool {
        guard let folder = notesFolder, NotesAttachments.hasPicture(pb) else { return false }
        let files = NotesAttachments.pictureFiles(on: pb)
        let names = files.isEmpty ? [NotesAttachments.savePasted(pb, notesFolder: folder)].compactMap { $0 }
                                  : files.compactMap { NotesAttachments.copy($0, notesFolder: folder) }
        guard !names.isEmpty else { return false }
        insertBlock(names.map { "![[\($0)]]" }.joined(separator: "\n"))
        return true
    }

    /// Puts `block` on its own line(s) at the cursor.
    func insertBlock(_ block: String) {
        let s = string as NSString
        let sel = selectedRange()
        var text = block
        if sel.location > 0, s.character(at: sel.location - 1) != 10 { text = "\n" + text }
        // Always end with a new line, so the cursor lands below the picture (which then shows) rather than on it.
        text += "\n"
        insertText(text, replacementRange: sel)
        scrollRangeToVisible(selectedRange())
    }
}
#endif
