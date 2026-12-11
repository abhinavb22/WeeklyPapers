import SwiftUI

#if os(iOS)
import UIKit

/// iPad: a UITextView that edits Markdown, styled with the same `MarkdownStyler` as the Mac (TextKit 1,
/// so hidden markers take no space and pictures are drawn over their lines). Tap a task box ("- [ ]")
/// to tick it; paste a picture to save it in Notes/attachments/; tap a handwriting picture to edit it.
struct MarkdownEditor: UIViewRepresentable {
    @Binding var text: String
    let theme: NotesTheme
    let live: Bool
    /// Where pictures are looked up and pasted ones saved (Notes/attachments/).
    var notesFolder: URL? = nil
    /// Lets the Notes header insert text (a table, a picture) at the cursor.
    var bridge: NotesEditorBridge? = nil

    func makeUIView(context: Context) -> NotesTextView {
        let storage = NSTextStorage()
        let layout = NotesLayoutManager()
        storage.addLayoutManager(layout)
        let container = NSTextContainer(size: CGSize(width: 0, height: CGFloat.greatestFiniteMagnitude))
        container.widthTracksTextView = true
        layout.addTextContainer(container)

        let tv = NotesTextView(frame: .zero, textContainer: container)
        tv.smartQuotesType = .no
        tv.smartDashesType = .no
        tv.alwaysBounceVertical = true
        tv.keyboardDismissMode = .interactive
        tv.textContainerInset = UIEdgeInsets(top: 14, left: 18, bottom: 14, right: 18)
        tv.delegate = context.coordinator
        tv.text = text
        tv.selectedRange = NSRange(location: (text as NSString).length, length: 0)
        tv.notesFolder = notesFolder
        tv.onToggleTask = { [weak coordinator = context.coordinator] in coordinator?.textDidChangeExternally() }
        tv.onWidthChange = { [weak coordinator = context.coordinator] in coordinator?.restyle() }
        tv.onEditHandwriting = { [weak coordinator = context.coordinator] name in coordinator?.parent.bridge?.editHandwriting?(name) }
        bridge?.textView = tv
        bridge?.refresh = { [weak coordinator = context.coordinator] in coordinator?.restyle() }
        context.coordinator.textView = tv
        context.coordinator.apply(theme: theme, live: live, force: true)
        return tv
    }

    func updateUIView(_ tv: NotesTextView, context: Context) {
        let c = context.coordinator
        c.parent = self
        tv.notesFolder = notesFolder
        bridge?.textView = tv
        if tv.text != text {
            if bridge?.keepPositionOnce == true {
                bridge?.keepPositionOnce = false
                let sel = tv.selectedRange, offset = tv.contentOffset
                tv.text = text
                tv.selectedRange = NSRange(location: min(sel.location, (text as NSString).length), length: 0)
                tv.setContentOffset(offset, animated: false)
            } else {
                tv.text = text
                tv.selectedRange = NSRange(location: (text as NSString).length, length: 0)
            }
            c.apply(theme: theme, live: live, force: true)
        } else {
            c.apply(theme: theme, live: live, force: false)
        }
    }

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    @MainActor final class Coordinator: NSObject, UITextViewDelegate {
        var parent: MarkdownEditor
        weak var textView: NotesTextView?
        private var styledTheme: NotesTheme?
        private var styledLive: Bool?
        private var activeLines = NSRange(location: NSNotFound, length: 0)

        init(_ parent: MarkdownEditor) { self.parent = parent }

        func apply(theme: NotesTheme, live: Bool, force: Bool) {
            guard let tv = textView else { return }
            guard force || theme != styledTheme || live != styledLive else { return }
            styledTheme = theme; styledLive = live
            tv.backgroundColor = theme.nsBackground
            tv.tintColor = theme.nsAccent
            tv.overrideUserInterfaceStyle = theme == .night ? .dark : .light
            restyle()
        }

        func restyle() {
            guard let tv = textView, tv.markedTextRange == nil, let theme = styledTheme else { return }
            let storage = tv.textStorage
            activeLines = (tv.text as NSString).lineRange(for: tv.selectedRange)
            let pad = tv.textContainer.lineFragmentPadding
            let width = max(tv.bounds.width - tv.textContainerInset.left - tv.textContainerInset.right - pad * 2, 200)
            let styler = MarkdownStyler(theme: theme, live: styledLive ?? true, notesFolder: parent.notesFolder, contentWidth: width)
            let sel = tv.selectedRange
            styler.style(storage, activeLines: activeLines)
            tv.selectedRange = sel
            tv.typingAttributes = styler.bodyAttributes
        }

        func textViewDidChange(_ textView: UITextView) {
            parent.text = textView.text
            restyle()
        }

        func textDidChangeExternally() {
            guard let tv = textView else { return }
            parent.text = tv.text
            restyle()
        }

        func textViewDidChangeSelection(_ textView: UITextView) {
            guard styledLive == true else { return }
            let lines = (textView.text as NSString).lineRange(for: textView.selectedRange)
            if lines != activeLines { restyle() }
        }
    }
}

/// The iPad notes text view: task boxes, pasted pictures, handwriting pictures.
final class NotesTextView: UITextView {
    var notesFolder: URL?
    var onToggleTask: (() -> Void)?
    var onWidthChange: (() -> Void)?
    /// Tapped a handwriting picture (its file name in attachments/).
    var onEditHandwriting: ((String) -> Void)?
    private var lastWidth: CGFloat = 0

    override init(frame: CGRect, textContainer: NSTextContainer?) {
        super.init(frame: frame, textContainer: textContainer)
        let tap = UITapGestureRecognizer(target: self, action: #selector(tapped(_:)))
        tap.cancelsTouchesInView = false
        addGestureRecognizer(tap)
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    override func layoutSubviews() {
        super.layoutSubviews()
        if abs(bounds.width - lastWidth) > 2 {
            lastWidth = bounds.width
            onWidthChange?()
        }
    }

    /// A tap on "[ ]" ticks the task; a tap on a handwriting picture opens it for editing.
    @objc private func tapped(_ g: UITapGestureRecognizer) {
        let point = g.location(in: self)
        let s = text as NSString
        guard s.length > 0 else { return }
        let containerPoint = CGPoint(x: point.x - textContainerInset.left, y: point.y - textContainerInset.top)
        let index = layoutManager.characterIndex(for: containerPoint, in: textContainer, fractionOfDistanceBetweenInsertionPoints: nil)
        let line = s.lineRange(for: NSRange(location: min(index, s.length - 1), length: 0))
        let lineText = s.substring(with: line)

        // Handwriting picture: the whole line is the picture.
        if let img = NoteMarkdown.image(in: lineText.trimmingCharacters(in: .newlines)),
           img.target.hasPrefix(Handwriting.prefix), !NSLocationInRange(selectedRange.location, line) {
            onEditHandwriting?((img.target as NSString).lastPathComponent)
            return
        }

        if let m = lineText.range(of: #"^\s*[-*+] \[( |x|X)\]"#, options: .regularExpression) {
            let boxStart = line.location + lineText.distance(from: lineText.startIndex, to: m.upperBound) - 3
            if index >= boxStart, index <= boxStart + 3 {
                let mark = NSRange(location: boxStart + 1, length: 1)
                let ticked = s.substring(with: mark) != " "
                textStorage.replaceCharacters(in: mark, with: ticked ? " " : "x")
                onToggleTask?()
            }
        }
    }

    // MARK: Pictures

    override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
        if action == #selector(paste(_:)), notesFolder != nil, UIPasteboard.general.hasImages { return true }
        return super.canPerformAction(action, withSender: sender)
    }

    override func paste(_ sender: Any?) {
        let pb = UIPasteboard.general
        if let folder = notesFolder, pb.hasImages, !pb.hasStrings || pb.string?.contains("://") == true,
           let png = pb.image?.pngData(), let name = NotesAttachments.savePNG(png, notesFolder: folder) {
            insertBlock("![[\(name)]]")
            return
        }
        super.paste(sender)
    }

    /// Puts `block` on its own line(s) at the cursor.
    func insertBlock(_ block: String) {
        let s = text as NSString
        let sel = selectedRange
        var t = block
        if sel.location > 0, s.character(at: sel.location - 1) != 10 { t = "\n" + t }
        t += "\n"
        if let range = textRange(from: position(from: beginningOfDocument, offset: sel.location) ?? endOfDocument,
                                 to: position(from: beginningOfDocument, offset: NSMaxRange(sel)) ?? endOfDocument) {
            replace(range, withText: t)
        }
        scrollRangeToVisible(selectedRange)
    }
}
#endif
