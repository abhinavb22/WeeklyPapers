import SwiftUI
import AppKit

// MARK: - Theme

/// Day (soft neutral grey, not bright white) / night look for the notes pane, switched with the sun/moon button (independent of the system).
enum NotesTheme: String, CaseIterable {
    case day, night
    static let key = "notesTheme"

    /// The theme to start with: whatever the system is using.
    static var systemDefault: NotesTheme {
        NSApp.effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? .night : .day
    }

    var scheme: ColorScheme { self == .night ? .dark : .light }
    var toggled: NotesTheme { self == .night ? .day : .night }

    var nsBackground: NSColor { NSColor(hex: self == .night ? 0x1E1F22 : 0xF2F3F5) }
    var nsText: NSColor       { NSColor(hex: self == .night ? 0xDCDDDE : 0x2B2F36) }
    var nsSecondary: NSColor  { NSColor(hex: self == .night ? 0x9AA0A8 : 0x5F6672) }
    var nsFaint: NSColor      { NSColor(hex: self == .night ? 0x5C616B : 0xA2A8B2) }
    var nsAccent: NSColor     { NSColor(hex: self == .night ? 0xA88BFA : 0x5B4BC4) }
    var nsCodeBG: NSColor     { NSColor(hex: self == .night ? 0x2A2C31 : 0xE5E7EB) }
    var nsMarkBG: NSColor     { self == .night ? NSColor(hex: 0x8A7A1F, alpha: 0.55) : NSColor(hex: 0xFFE27A, alpha: 0.6) }

    var background: Color { Color(nsColor: nsBackground) }
    var text: Color { Color(nsColor: nsText) }
    var secondary: Color { Color(nsColor: nsSecondary) }
    var faint: Color { Color(nsColor: nsFaint) }
    var accent: Color { Color(nsColor: nsAccent) }
    var codeBG: Color { Color(nsColor: nsCodeBG) }
}

/// Source: plain Markdown. Live: styled as you type, markers hidden except on the line you're on.
/// Reading: the rendered note.
enum NotesMode: String, CaseIterable, Identifiable {
    case source, live, reading
    static let key = "notesMode"
    var id: String { rawValue }
    var title: String {
        switch self {
        case .source: "Source"
        case .live: "Live"
        case .reading: "Reading"
        }
    }
    var help: String {
        switch self {
        case .source: "Source: plain Markdown"
        case .live: "Live preview: formatted as you type (like Obsidian)"
        case .reading: "Reading view: the finished note"
        }
    }
}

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

// MARK: - Styling

/// Applies Markdown styling to the whole note (notes are short, so this is cheap).
struct MarkdownStyler {
    let theme: NotesTheme
    let live: Bool
    var notesFolder: URL? = nil
    var contentWidth: CGFloat = 500

    var tableStyle: NoteMarkdown.Style {
        NoteMarkdown.Style(font: .systemFont(ofSize: 13), text: theme.nsText, secondary: theme.nsSecondary, accent: theme.nsAccent,
                           border: theme.nsFaint, headerBG: theme.nsCodeBG, codeBG: theme.nsCodeBG, markBG: theme.nsMarkBG)
    }

    /// A line replaced by a picture: the text hidden, the line as tall as the picture (drawn by NotesLayoutManager).
    private func pictureLine(_ storage: NSTextStorage, line: NSRange, image: NSImage, size: NSSize) {
        let p = NSMutableParagraphStyle()
        p.minimumLineHeight = size.height + 8; p.maximumLineHeight = size.height + 8
        p.paragraphSpacing = 4; p.paragraphSpacingBefore = 2
        storage.addAttributes([.font: NSFont.systemFont(ofSize: 0.01), .foregroundColor: NSColor.clear, .paragraphStyle: p], range: line)
        let s = storage.string as NSString
        var body = line
        while body.length > 0, [10, 13].contains(s.character(at: NSMaxRange(body) - 1)) { body.length -= 1 }
        if body.length > 0 { storage.addAttribute(.notesPicture, value: NotesPicture(image: image, size: size), range: body) }
    }

    private var bodySize: CGFloat { live ? 14.5 : 13 }
    private var bodyFont: NSFont { live ? .systemFont(ofSize: bodySize) : .monospacedSystemFont(ofSize: bodySize, weight: .regular) }

    private var paragraph: NSParagraphStyle {
        let p = NSMutableParagraphStyle()
        p.lineSpacing = live ? 3 : 2
        p.paragraphSpacing = live ? 5 : 2
        return p
    }

    var bodyAttributes: [NSAttributedString.Key: Any] {
        [.font: bodyFont, .foregroundColor: theme.nsText, .paragraphStyle: paragraph]
    }

    /// Markers off the current line take no space and can't be seen.
    private var hidden: [NSAttributedString.Key: Any] {
        [.font: NSFont.systemFont(ofSize: 0.01), .foregroundColor: NSColor.clear]
    }

    /// A whole line folded away: no width, (almost) no height.
    private var foldedLine: [NSAttributedString.Key: Any] {
        let p = NSMutableParagraphStyle()
        p.minimumLineHeight = 0.01; p.maximumLineHeight = 0.01
        p.lineSpacing = 0; p.paragraphSpacing = 0; p.paragraphSpacingBefore = 0
        return [.font: NSFont.systemFont(ofSize: 0.01), .foregroundColor: NSColor.clear, .paragraphStyle: p]
    }

    private static let foldedKeys: Set<String> = ["title", "authors", "url", "pdf", "tags", "aliases", "cssclasses"]

    private func compactProperties(_ storage: NSTextStorage, block: NSRange) {
        let s = storage.string as NSString
        var lines: [NSRange] = []
        s.enumerateSubstrings(in: block, options: [.byLines, .substringNotRequired]) { _, _, enclosing, _ in lines.append(enclosing) }
        var lastShown: NSRange?
        for line in lines {
            let text = s.substring(with: line)
            let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
            guard let colon = text.firstIndex(of: ":"), !trimmed.hasPrefix("-"), !text.hasPrefix(" "),
                  case let key = String(text[..<colon]).trimmingCharacters(in: .whitespaces),
                  !Self.foldedKeys.contains(key),
                  !text[text.index(after: colon)...].trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
                storage.addAttributes(foldedLine, range: line)
                continue
            }
            let keyLen = text.distance(from: text.startIndex, to: colon) + 1
            let p = NSMutableParagraphStyle(); p.lineSpacing = 1; p.paragraphSpacing = 1
            storage.addAttributes([.font: NSFont.systemFont(ofSize: 11.5), .foregroundColor: theme.nsSecondary, .paragraphStyle: p], range: line)
            storage.addAttributes([.foregroundColor: theme.nsFaint, .font: NSFont.systemFont(ofSize: 11.5, weight: .medium)],
                                  range: NSRange(location: line.location, length: keyLen))
            // Hide the quotes around a quoted value.
            let valueRange = NSRange(location: line.location + keyLen, length: line.length - keyLen)
            let value = s.substring(with: valueRange)
            if let open = value.firstIndex(of: "\""), let close = value.lastIndex(of: "\""), open < close {
                for i in [open, close] {
                    storage.addAttributes([.font: NSFont.systemFont(ofSize: 0.01), .foregroundColor: NSColor.clear],
                                          range: NSRange(location: valueRange.location + value.distance(from: value.startIndex, to: i), length: 1))
                }
            }
            lastShown = line
        }
        // A little space between the properties and the note.
        if let lastShown {
            let p = NSMutableParagraphStyle(); p.lineSpacing = 1; p.paragraphSpacing = 12
            storage.addAttribute(.paragraphStyle, value: p, range: lastShown)
        }
    }

    func style(_ storage: NSTextStorage, activeLines: NSRange) {
        let s = storage.string as NSString
        let all = NSRange(location: 0, length: s.length)
        storage.beginEditing()
        storage.setAttributes(bodyAttributes, range: all)
        defer { storage.endEditing() }
        guard live else { return }

        func lineIsActive(_ r: NSRange) -> Bool {
            let line = s.lineRange(for: NSRange(location: r.location, length: 0))
            return NSEqualRanges(line, activeLines) || NSIntersectionRange(line, activeLines).length > 0
        }
        func marker(_ r: NSRange) {
            guard r.length > 0 else { return }
            if lineIsActive(r) {
                storage.addAttribute(.foregroundColor, value: theme.nsFaint, range: r)
            } else {
                storage.addAttributes(hidden, range: r)
            }
        }
        func each(_ pattern: String, options: NSRegularExpression.Options = [.anchorsMatchLines], in range: NSRange = all,
                  _ body: (NSTextCheckingResult) -> Void) {
            guard let re = try? NSRegularExpression(pattern: pattern, options: options) else { return }
            re.enumerateMatches(in: storage.string, range: range) { m, _, _ in if let m { body(m) } }
        }

        // Ranges left alone by inline styling: the properties block and code blocks.
        var protected: [NSRange] = []

        // YAML properties at the top. With the cursor inside them: all lines, small and quiet. Otherwise
        // compact: only journal, date, DOI (and any other short property) as "key value" lines; title,
        // authors, url, pdf, tags and the --- lines fold away. Click a property line to see them all.
        if s.hasPrefix("---"), let re = try? NSRegularExpression(pattern: #"\A---[^\n]*\n[\s\S]*?\n---[^\n]*(\n|\z)"#),
           let m = re.firstMatch(in: storage.string, range: all) {
            protected.append(m.range)
            if NSIntersectionRange(m.range, activeLines).length > 0 || NSLocationInRange(activeLines.location, m.range) {
                storage.addAttributes([.font: NSFont.monospacedSystemFont(ofSize: 11, weight: .regular),
                                       .foregroundColor: theme.nsSecondary], range: m.range)
            } else {
                compactProperties(storage, block: m.range)
            }
        }

        // Fenced code blocks.
        each(#"^```[^\n]*\n[\s\S]*?^```[^\n]*$"#) { m in
            storage.addAttributes([.font: NSFont.monospacedSystemFont(ofSize: 12.5, weight: .regular),
                                   .backgroundColor: theme.nsCodeBG], range: m.range)
            protected.append(m.range)
        }
        func isProtected(_ r: NSRange) -> Bool { protected.contains { NSIntersectionRange($0, r).length > 0 } }

        // Pictures (a line that is only ![[…]] or ![](…)) and tables: shown as themselves, except while
        // the cursor is on them, when the Markdown shows (like Obsidian).
        var lines: [NSRange] = []
        s.enumerateSubstrings(in: all, options: [.byLines, .substringNotRequired]) { _, _, enclosing, _ in lines.append(enclosing) }
        var li = 0
        while li < lines.count {
            let line = lines[li]
            defer { li += 1 }
            guard !isProtected(line) else { continue }
            let text = s.substring(with: line).trimmingCharacters(in: .newlines)
            if let img = NoteMarkdown.image(in: text) {
                protected.append(line)
                let active = NSIntersectionRange(line, activeLines).length > 0 || NSLocationInRange(activeLines.location, line)
                if !active, let folder = notesFolder, let url = NoteMarkdown.resolveImage(img.target, notesFolder: folder),
                   let image = NoteMarkdown.loadImage(url) {
                    pictureLine(storage, line: line, image: image, size: NoteMarkdown.displaySize(image, requested: img.width, maxWidth: contentWidth))
                } else {
                    storage.addAttribute(.foregroundColor, value: active ? theme.nsAccent : theme.nsFaint, range: line)
                }
                continue
            }
            if text.contains("|"), li + 1 < lines.count, NoteMarkdown.isTableSeparator(s.substring(with: lines[li + 1])) {
                var end = li + 2
                while end < lines.count {
                    let t = s.substring(with: lines[end])
                    if !t.contains("|") || t.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { break }
                    end += 1
                }
                let tableRange = NSUnionRange(line, lines[end - 1])
                protected.append(tableRange)
                let active = NSIntersectionRange(tableRange, activeLines).length > 0 || NSLocationInRange(activeLines.location, tableRange)
                let rows = (li + 2..<end).map { NoteMarkdown.cells(s.substring(with: lines[$0]).trimmingCharacters(in: .newlines)) }
                let header = NoteMarkdown.cells(text)
                if !active, let image = NoteMarkdown.tableImage(source: s.substring(with: tableRange), header: header, rows: rows,
                                                                 style: tableStyle, maxWidth: contentWidth, key: theme.rawValue) {
                    pictureLine(storage, line: line, image: image, size: image.size)
                    for k in (li + 1)..<end { storage.addAttributes(foldedLine, range: lines[k]) }
                } else {
                    // Editing: monospaced so the columns roughly line up, pipes faint, header bold.
                    storage.addAttribute(.font, value: NSFont.monospacedSystemFont(ofSize: bodySize - 1.5, weight: .regular), range: tableRange)
                    storage.addAttribute(.font, value: NSFont.monospacedSystemFont(ofSize: bodySize - 1.5, weight: .semibold), range: line)
                    storage.addAttribute(.foregroundColor, value: theme.nsFaint, range: lines[li + 1])
                    each(#"\|"#, options: [], in: tableRange) { m in storage.addAttribute(.foregroundColor, value: theme.nsFaint, range: m.range) }
                }
                li = end - 1
                continue
            }
        }

        // Headings: bigger, bold; "## " hidden off the current line.
        each(#"^(#{1,6})([ \t]+)(.*)$"#) { m in
            guard !isProtected(m.range) else { return }
            let level = m.range(at: 1).length
            let size: CGFloat = [24, 20, 17.5, 15.5, 14.5, 14][level - 1]
            let font = level <= 2 ? (NSFont(name: "Charter-Bold", size: size + 1) ?? .boldSystemFont(ofSize: size))
                                  : NSFont.systemFont(ofSize: size, weight: .semibold)
            let p = NSMutableParagraphStyle(); p.paragraphSpacingBefore = level <= 2 ? 8 : 4; p.paragraphSpacing = 4
            storage.addAttributes([.font: font, .paragraphStyle: p], range: m.range)
            marker(NSUnionRange(m.range(at: 1), m.range(at: 2)))
        }

        // Quotes: italic, quieter, accent marker.
        each(#"^(>[ \t]?)(.*)$"#) { m in
            guard !isProtected(m.range) else { return }
            let italic = NSFontManager.shared.convert(bodyFont, toHaveTrait: .italicFontMask)
            storage.addAttributes([.font: italic, .foregroundColor: theme.nsSecondary], range: m.range(at: 2))
            storage.addAttribute(.foregroundColor, value: theme.nsAccent, range: m.range(at: 1))
            let p = NSMutableParagraphStyle(); p.headIndent = 12; p.firstLineHeadIndent = 0; p.lineSpacing = 3
            storage.addAttribute(.paragraphStyle, value: p, range: m.range)
        }

        // Lists: accent bullets / numbers, hanging indent; ticked tasks struck through.
        each(#"^([ \t]*)([-*+]|\d+[.)])([ \t]+)(\[( |x|X)\][ \t]+)?(.*)$"#) { m in
            guard !isProtected(m.range) else { return }
            storage.addAttributes([.foregroundColor: theme.nsAccent, .font: NSFont.systemFont(ofSize: bodySize, weight: .bold)], range: m.range(at: 2))
            if m.range(at: 4).location != NSNotFound {
                storage.addAttributes([.foregroundColor: theme.nsAccent,
                                       .font: NSFont.monospacedSystemFont(ofSize: bodySize - 1, weight: .semibold)], range: m.range(at: 4))
                if s.substring(with: m.range(at: 5)) != " " {
                    storage.addAttributes([.strikethroughStyle: NSUnderlineStyle.single.rawValue,
                                           .foregroundColor: theme.nsSecondary], range: m.range(at: 6))
                }
            }
        }

        // Horizontal rule.
        each(#"^(-{3,}|\*{3,}|_{3,})[ \t]*$"#) { m in
            guard !isProtected(m.range) else { return }
            storage.addAttribute(.foregroundColor, value: theme.nsFaint, range: m.range)
        }

        // Inline: **bold**, *italic*, ~~strike~~, ==highlight==, `code`, [[wiki]], [text](url).
        func inline(_ pattern: String, open: Int, close: Int, attrs: (NSRange) -> [NSAttributedString.Key: Any]) {
            each(pattern, options: []) { m in
                guard !isProtected(m.range) else { return }
                let inner = NSRange(location: m.range.location + open, length: m.range.length - open - close)
                guard inner.length > 0 else { return }
                storage.addAttributes(attrs(inner), range: inner)
                marker(NSRange(location: m.range.location, length: open))
                marker(NSRange(location: NSMaxRange(m.range) - close, length: close))
            }
        }
        func withTrait(_ r: NSRange, _ trait: NSFontTraitMask) -> NSFont {
            let current = storage.attribute(.font, at: r.location, effectiveRange: nil) as? NSFont ?? bodyFont
            return NSFontManager.shared.convert(current, toHaveTrait: trait)
        }
        inline(#"(\*\*|__)(?=\S)([^\n]+?)(?<=\S)\1"#, open: 2, close: 2) { [.font: withTrait($0, .boldFontMask)] }
        inline(#"(?<![\*\w])\*(?![\s\*])([^\n\*]+?)(?<!\s)\*(?![\*\w])"#, open: 1, close: 1) { [.font: withTrait($0, .italicFontMask)] }
        inline(#"(?<![_\w])_(?![\s_])([^\n_]+?)(?<!\s)_(?![_\w])"#, open: 1, close: 1) { [.font: withTrait($0, .italicFontMask)] }
        inline(#"~~(?=\S)([^\n]+?)(?<=\S)~~"#, open: 2, close: 2) { _ in [.strikethroughStyle: NSUnderlineStyle.single.rawValue, .foregroundColor: theme.nsSecondary] }
        inline(#"==(?=\S)([^\n]+?)(?<=\S)=="#, open: 2, close: 2) { _ in [.backgroundColor: theme.nsMarkBG] }
        inline(#"`([^`\n]+)`"#, open: 1, close: 1) { _ in [.font: NSFont.monospacedSystemFont(ofSize: bodySize - 1.5, weight: .regular), .backgroundColor: theme.nsCodeBG] }
        inline(#"\[\[([^\]\n]+)\]\]"#, open: 2, close: 2) { _ in [.foregroundColor: theme.nsAccent] }

        // [text](url): the text in the accent colour; "[", "](url)" hidden off the current line.
        each(#"\[([^\]\n]+)\]\(([^)\n]+)\)"#, options: []) { m in
            guard !isProtected(m.range) else { return }
            let label = m.range(at: 1)
            storage.addAttributes([.foregroundColor: theme.nsAccent, .underlineStyle: NSUnderlineStyle.single.rawValue], range: label)
            if let url = URL(string: s.substring(with: m.range(at: 2))) { storage.addAttribute(.link, value: url, range: label) }
            marker(NSRange(location: m.range.location, length: 1))
            marker(NSRange(location: NSMaxRange(label), length: NSMaxRange(m.range) - NSMaxRange(label)))
        }
    }
}


// MARK: - Pictures in the editor

extension NSAttributedString.Key {
    /// A picture drawn over a line in the Live editor (the line itself is hidden).
    static let notesPicture = NSAttributedString.Key("WeeklyPapersNotesPicture")
}

final class NotesPicture: NSObject {
    let image: NSImage
    let size: NSSize
    init(image: NSImage, size: NSSize) { self.image = image; self.size = size }
}

/// Draws pictures (and tables, drawn as pictures) on the lines that carry `.notesPicture`.
final class NotesLayoutManager: NSLayoutManager {
    override func drawBackground(forGlyphRange glyphsToShow: NSRange, at origin: NSPoint) {
        super.drawBackground(forGlyphRange: glyphsToShow, at: origin)
        guard let storage = textStorage else { return }
        let chars = characterRange(forGlyphRange: glyphsToShow, actualGlyphRange: nil)
        storage.enumerateAttribute(.notesPicture, in: chars) { value, range, _ in
            guard let pic = value as? NotesPicture else { return }
            let glyph = glyphIndexForCharacter(at: range.location)
            var effective = NSRange()
            let rect = lineFragmentRect(forGlyphAt: glyph, effectiveRange: &effective)
            let pad = textContainer(forGlyphAt: glyph, effectiveRange: nil)?.lineFragmentPadding ?? 5
            let target = NSRect(x: origin.x + rect.minX + pad, y: origin.y + rect.minY + 4, width: pic.size.width, height: pic.size.height)
            pic.image.draw(in: target, from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: [.interpolation: NSImageInterpolation.high.rawValue])
        }
    }
}

/// Lets the Notes header put text at the editor's cursor.
@MainActor final class NotesEditorBridge {
    weak var textView: NSTextView?
    /// The next text change came from the same note open in another window: keep the cursor and
    /// scroll position instead of jumping to the end.
    var keepPositionOnce = false

    /// Inserts `block` on lines of its own at the cursor. Returns false when there's no editor (Reading mode).
    @discardableResult
    func insertBlock(_ block: String) -> Bool {
        guard let tv = textView, tv.window != nil else { return false }
        (tv as? TaskTextView)?.insertBlock(block)
        tv.window?.makeFirstResponder(tv)
        return true
    }
}

/// Pictures pasted or dropped into a note are saved in Notes/attachments/.
enum NotesAttachments {
    static func folder(_ notesFolder: URL) -> URL { notesFolder.appendingPathComponent("attachments", isDirectory: true) }

    static let pictureTypes: Set<String> = ["png", "jpg", "jpeg", "gif", "tif", "tiff", "heic", "webp", "bmp", "svg"]

    /// A file name that isn't taken yet ("name.png", "name 2.png", …).
    static func freeName(_ name: String, in folder: URL) -> String {
        let fm = FileManager.default
        let base = (name as NSString).deletingPathExtension, ext = (name as NSString).pathExtension
        var candidate = name, n = 2
        while fm.fileExists(atPath: folder.appendingPathComponent(candidate).path) {
            candidate = "\(base) \(n)" + (ext.isEmpty ? "" : ".\(ext)"); n += 1
        }
        return candidate
    }

    /// Copies a picture file in; returns its new name.
    static func copy(_ url: URL, notesFolder: URL) -> String? {
        let dir = folder(notesFolder)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let access = url.startAccessingSecurityScopedResource()
        defer { if access { url.stopAccessingSecurityScopedResource() } }
        let name = freeName(url.lastPathComponent, in: dir)
        return (try? FileManager.default.copyItem(at: url, to: dir.appendingPathComponent(name))) != nil ? name : nil
    }

    /// Saves picture data from the clipboard as "Pasted image 20241129153012.png" (Obsidian's naming).
    static func savePasted(_ pb: NSPasteboard, notesFolder: URL) -> String? {
        var png = pb.data(forType: .png)
        if png == nil, let tiff = pb.data(forType: .tiff) ?? NSImage(pasteboard: pb)?.tiffRepresentation,
           let rep = NSBitmapImageRep(data: tiff) {
            png = rep.representation(using: .png, properties: [:])
        }
        guard let png else { return nil }
        let dir = folder(notesFolder)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let f = DateFormatter(); f.dateFormat = "yyyyMMddHHmmss"; f.locale = Locale(identifier: "en_US_POSIX")
        let name = freeName("Pasted image \(f.string(from: .now)).png", in: dir)
        return (try? png.write(to: dir.appendingPathComponent(name))) != nil ? name : nil
    }

    static func pictureFiles(on pb: NSPasteboard) -> [URL] {
        let urls = pb.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL] ?? []
        return urls.filter { pictureTypes.contains($0.pathExtension.lowercased()) }
    }

    /// A picture to paste or drop: picture files, or picture data without text (a screenshot, "Copy Image"
    /// in a browser, which comes with the picture's address). Text copied from Word or a web page comes with
    /// a picture of itself too; that stays text.
    static func hasPicture(_ pb: NSPasteboard) -> Bool {
        if !pictureFiles(on: pb).isEmpty { return true }
        guard pb.availableType(from: [.png, .tiff]) != nil else { return false }
        guard let text = pb.string(forType: .string)?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else { return true }
        return pb.availableType(from: [.rtf, .html]) == nil && !text.contains(" ") && text.contains("://")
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
