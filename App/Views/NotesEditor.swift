import SwiftUI
#if os(macOS)
import AppKit
#else
import UIKit
#endif

// MARK: - Theme

/// Day (soft neutral grey, not bright white) / night look for the notes pane, switched with the sun/moon button (independent of the system).
enum NotesTheme: String, CaseIterable {
    case day, night
    static let key = "notesTheme"

    /// The theme to start with: whatever the system is using.
    static var systemDefault: NotesTheme {
        #if os(macOS)
        NSApp.effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? .night : .day
        #else
        UITraitCollection.current.userInterfaceStyle == .dark ? .night : .day
        #endif
    }

    var scheme: ColorScheme { self == .night ? .dark : .light }
    var toggled: NotesTheme { self == .night ? .day : .night }

    var nsBackground: PlatformColor { PlatformColor(hex: self == .night ? 0x1E1F22 : 0xF2F3F5) }
    var nsText: PlatformColor       { PlatformColor(hex: self == .night ? 0xDCDDDE : 0x2B2F36) }
    var nsSecondary: PlatformColor  { PlatformColor(hex: self == .night ? 0x9AA0A8 : 0x5F6672) }
    var nsFaint: PlatformColor      { PlatformColor(hex: self == .night ? 0x5C616B : 0xA2A8B2) }
    var nsAccent: PlatformColor     { PlatformColor(hex: self == .night ? 0xA88BFA : 0x5B4BC4) }
    var nsCodeBG: PlatformColor     { PlatformColor(hex: self == .night ? 0x2A2C31 : 0xE5E7EB) }
    var nsMarkBG: PlatformColor     { self == .night ? PlatformColor(hex: 0x8A7A1F, alpha: 0.55) : PlatformColor(hex: 0xFFE27A, alpha: 0.6) }

    var background: Color { Color(platformColor: nsBackground) }
    var text: Color { Color(platformColor: nsText) }
    var secondary: Color { Color(platformColor: nsSecondary) }
    var faint: Color { Color(platformColor: nsFaint) }
    var accent: Color { Color(platformColor: nsAccent) }
    var codeBG: Color { Color(platformColor: nsCodeBG) }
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
    private func pictureLine(_ storage: NSTextStorage, line: NSRange, image: PlatformImage, size: CGSize) {
        let p = NSMutableParagraphStyle()
        p.minimumLineHeight = size.height + 8; p.maximumLineHeight = size.height + 8
        p.paragraphSpacing = 4; p.paragraphSpacingBefore = 2
        storage.addAttributes([.font: PlatformFont.systemFont(ofSize: 0.01), .foregroundColor: PlatformColor.clear, .paragraphStyle: p], range: line)
        let s = storage.string as NSString
        var body = line
        while body.length > 0, [10, 13].contains(s.character(at: NSMaxRange(body) - 1)) { body.length -= 1 }
        if body.length > 0 { storage.addAttribute(.notesPicture, value: NotesPicture(image: image, size: size), range: body) }
    }

    private var bodySize: CGFloat { live ? 14.5 : 13 }
    private var bodyFont: PlatformFont { live ? .systemFont(ofSize: bodySize) : .monospacedSystemFont(ofSize: bodySize, weight: .regular) }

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
        [.font: PlatformFont.systemFont(ofSize: 0.01), .foregroundColor: PlatformColor.clear]
    }

    /// A whole line folded away: no width, (almost) no height.
    private var foldedLine: [NSAttributedString.Key: Any] {
        let p = NSMutableParagraphStyle()
        p.minimumLineHeight = 0.01; p.maximumLineHeight = 0.01
        p.lineSpacing = 0; p.paragraphSpacing = 0; p.paragraphSpacingBefore = 0
        return [.font: PlatformFont.systemFont(ofSize: 0.01), .foregroundColor: PlatformColor.clear, .paragraphStyle: p]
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
            storage.addAttributes([.font: PlatformFont.systemFont(ofSize: 11.5), .foregroundColor: theme.nsSecondary, .paragraphStyle: p], range: line)
            storage.addAttributes([.foregroundColor: theme.nsFaint, .font: PlatformFont.systemFont(ofSize: 11.5, weight: .medium)],
                                  range: NSRange(location: line.location, length: keyLen))
            // Hide the quotes around a quoted value.
            let valueRange = NSRange(location: line.location + keyLen, length: line.length - keyLen)
            let value = s.substring(with: valueRange)
            if let open = value.firstIndex(of: "\""), let close = value.lastIndex(of: "\""), open < close {
                for i in [open, close] {
                    storage.addAttributes([.font: PlatformFont.systemFont(ofSize: 0.01), .foregroundColor: PlatformColor.clear],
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
                storage.addAttributes([.font: PlatformFont.monospacedSystemFont(ofSize: 11, weight: .regular),
                                       .foregroundColor: theme.nsSecondary], range: m.range)
            } else {
                compactProperties(storage, block: m.range)
            }
        }

        // Fenced code blocks.
        each(#"^```[^\n]*\n[\s\S]*?^```[^\n]*$"#) { m in
            storage.addAttributes([.font: PlatformFont.monospacedSystemFont(ofSize: 12.5, weight: .regular),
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
                    storage.addAttribute(.font, value: PlatformFont.monospacedSystemFont(ofSize: bodySize - 1.5, weight: .regular), range: tableRange)
                    storage.addAttribute(.font, value: PlatformFont.monospacedSystemFont(ofSize: bodySize - 1.5, weight: .semibold), range: line)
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
            let font = level <= 2 ? (PlatformFont(name: "Charter-Bold", size: size + 1) ?? .boldSystemFont(ofSize: size))
                                  : PlatformFont.systemFont(ofSize: size, weight: .semibold)
            let p = NSMutableParagraphStyle(); p.paragraphSpacingBefore = level <= 2 ? 8 : 4; p.paragraphSpacing = 4
            storage.addAttributes([.font: font, .paragraphStyle: p], range: m.range)
            marker(NSUnionRange(m.range(at: 1), m.range(at: 2)))
        }

        // Quotes: italic, quieter, accent marker.
        each(#"^(>[ \t]?)(.*)$"#) { m in
            guard !isProtected(m.range) else { return }
            let italic = bodyFont.adding(italic: true)
            storage.addAttributes([.font: italic, .foregroundColor: theme.nsSecondary], range: m.range(at: 2))
            storage.addAttribute(.foregroundColor, value: theme.nsAccent, range: m.range(at: 1))
            let p = NSMutableParagraphStyle(); p.headIndent = 12; p.firstLineHeadIndent = 0; p.lineSpacing = 3
            storage.addAttribute(.paragraphStyle, value: p, range: m.range)
        }

        // Lists: accent bullets / numbers, hanging indent; ticked tasks struck through.
        each(#"^([ \t]*)([-*+]|\d+[.)])([ \t]+)(\[( |x|X)\][ \t]+)?(.*)$"#) { m in
            guard !isProtected(m.range) else { return }
            storage.addAttributes([.foregroundColor: theme.nsAccent, .font: PlatformFont.systemFont(ofSize: bodySize, weight: .bold)], range: m.range(at: 2))
            if m.range(at: 4).location != NSNotFound {
                storage.addAttributes([.foregroundColor: theme.nsAccent,
                                       .font: PlatformFont.monospacedSystemFont(ofSize: bodySize - 1, weight: .semibold)], range: m.range(at: 4))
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
        func withTrait(_ r: NSRange, bold: Bool = false, italic: Bool = false) -> PlatformFont {
            let current = storage.attribute(.font, at: r.location, effectiveRange: nil) as? PlatformFont ?? bodyFont
            return current.adding(bold: bold, italic: italic)
        }
        inline(#"(\*\*|__)(?=\S)([^\n]+?)(?<=\S)\1"#, open: 2, close: 2) { [.font: withTrait($0, bold: true)] }
        inline(#"(?<![\*\w])\*(?![\s\*])([^\n\*]+?)(?<!\s)\*(?![\*\w])"#, open: 1, close: 1) { [.font: withTrait($0, italic: true)] }
        inline(#"(?<![_\w])_(?![\s_])([^\n_]+?)(?<!\s)_(?![_\w])"#, open: 1, close: 1) { [.font: withTrait($0, italic: true)] }
        inline(#"~~(?=\S)([^\n]+?)(?<=\S)~~"#, open: 2, close: 2) { _ in [.strikethroughStyle: NSUnderlineStyle.single.rawValue, .foregroundColor: theme.nsSecondary] }
        inline(#"==(?=\S)([^\n]+?)(?<=\S)=="#, open: 2, close: 2) { _ in [.backgroundColor: theme.nsMarkBG] }
        inline(#"`([^`\n]+)`"#, open: 1, close: 1) { _ in [.font: PlatformFont.monospacedSystemFont(ofSize: bodySize - 1.5, weight: .regular), .backgroundColor: theme.nsCodeBG] }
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
    let image: PlatformImage
    let size: CGSize
    init(image: PlatformImage, size: CGSize) { self.image = image; self.size = size }
}

/// Draws pictures (and tables, drawn as pictures) on the lines that carry `.notesPicture`.
final class NotesLayoutManager: NSLayoutManager {
    override func drawBackground(forGlyphRange glyphsToShow: NSRange, at origin: CGPoint) {
        super.drawBackground(forGlyphRange: glyphsToShow, at: origin)
        guard let storage = textStorage else { return }
        let chars = characterRange(forGlyphRange: glyphsToShow, actualGlyphRange: nil)
        storage.enumerateAttribute(.notesPicture, in: chars) { value, range, _ in
            guard let pic = value as? NotesPicture else { return }
            let glyph = glyphIndexForCharacter(at: range.location)
            var effective = NSRange()
            let rect = lineFragmentRect(forGlyphAt: glyph, effectiveRange: &effective)
            let pad = textContainer(forGlyphAt: glyph, effectiveRange: nil)?.lineFragmentPadding ?? 5
            let target = CGRect(x: origin.x + rect.minX + pad, y: origin.y + rect.minY + 4, width: pic.size.width, height: pic.size.height)
            #if os(macOS)
            pic.image.draw(in: target, from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: [.interpolation: NSImageInterpolation.high.rawValue])
            #else
            pic.image.draw(in: target)
            #endif
        }
    }
}

/// Lets the Notes header put text at the editor's cursor.
@MainActor final class NotesEditorBridge {
    #if os(macOS)
    weak var textView: NSTextView?
    #else
    weak var textView: UITextView?
    #endif
    /// The next text change came from the same note open in another window: keep the cursor and
    /// scroll position instead of jumping to the end.
    var keepPositionOnce = false
    /// iPad: tapped a handwriting picture in the note (its file name); the notes pane opens it for editing.
    var editHandwriting: ((String) -> Void)?
    /// Redraws the note (a picture changed on disk, e.g. an edited handwriting).
    var refresh: (() -> Void)?

    /// The cursor position, if the editor is showing and holds exactly `text`.
    func cursor(matching text: String) -> Int? {
        guard let tv = textView, tv.window != nil else { return nil }
        #if os(macOS)
        return tv.string == text ? tv.selectedRange().location : nil
        #else
        return tv.text == text ? tv.selectedRange.location : nil
        #endif
    }

    /// Inserts `block` on lines of its own at the cursor. Returns false when there's no editor (Reading mode).
    @discardableResult
    func insertBlock(_ block: String) -> Bool {
        guard let tv = textView, tv.window != nil else { return false }
        #if os(macOS)
        (tv as? TaskTextView)?.insertBlock(block)
        tv.window?.makeFirstResponder(tv)
        #else
        (tv as? NotesTextView)?.insertBlock(block)
        tv.becomeFirstResponder()
        #endif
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

    /// Saves PNG data as a new picture ("<prefix> 20241129153012.png", Obsidian's naming); returns its name.
    static func savePNG(_ png: Data, prefix: String = "Pasted image", notesFolder: URL) -> String? {
        let dir = folder(notesFolder)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let f = DateFormatter(); f.dateFormat = "yyyyMMddHHmmss"; f.locale = Locale(identifier: "en_US_POSIX")
        let name = freeName("\(prefix) \(f.string(from: .now)).png", in: dir)
        return (try? png.write(to: dir.appendingPathComponent(name))) != nil ? name : nil
    }


    #if os(macOS)
    /// Saves picture data from the clipboard as "Pasted image 20241129153012.png" (Obsidian's naming).
    static func savePasted(_ pb: NSPasteboard, notesFolder: URL) -> String? {
        var png = pb.data(forType: .png)
        if png == nil, let tiff = pb.data(forType: .tiff) ?? NSImage(pasteboard: pb)?.tiffRepresentation,
           let rep = NSBitmapImageRep(data: tiff) {
            png = rep.representation(using: .png, properties: [:])
        }
        guard let png else { return nil }
        return savePNG(png, notesFolder: notesFolder)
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
    #endif
}
