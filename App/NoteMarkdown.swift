import Foundation
#if os(macOS)
import AppKit
#else
import UIKit
#endif

/// The Markdown of a note split into blocks, shared by the Reading view, the Live editor (pictures and
/// tables) and the PDF export. Pictures are files next to the note (Notes/attachments/), embedded the
/// way Obsidian does it: ![[Pasted image 20241129153012.png]] or ![](attachments/figure.png).
enum NoteMarkdown {
    enum Block {
        case properties([(String, String)])
        case heading(Int, String)
        case bullet(Int, String, Bool?)   // indent level, text, task state
        case numbered(String, String)
        case quote(String)
        case code(String)
        case rule
        case paragraph(String)
        case blank(Int)                    // extra empty lines (beyond the one that separates blocks)
        case image(String, CGFloat?)       // target as written, width from "|400"
        case table([String], [[String]])   // header, rows
    }

    // MARK: Parsing

    static func blocks(_ text: String) -> [Block] {
        var lines = text.components(separatedBy: "\n")
        var out: [Block] = []

        // YAML properties at the top.
        if lines.first?.trimmingCharacters(in: .whitespaces) == "---",
           let end = lines.dropFirst().firstIndex(where: { $0.trimmingCharacters(in: .whitespaces) == "---" }) {
            out.append(.properties(properties(Array(lines[1..<end]))))
            lines = Array(lines[(end + 1)...])
        }

        var paragraph: [String] = []
        var quote: [String] = []
        var code: [String]? = nil
        func flush() {
            if !paragraph.isEmpty { out.append(.paragraph(paragraph.joined(separator: "\n"))); paragraph = [] }
            if !quote.isEmpty { out.append(.quote(quote.joined(separator: "\n"))); quote = [] }
        }

        var i = 0
        while i < lines.count {
            let line = lines[i]
            let t = line.trimmingCharacters(in: .whitespaces)
            defer { i += 1 }
            if code != nil {
                if t.hasPrefix("```") { out.append(.code(code!.joined(separator: "\n"))); code = nil } else { code!.append(line) }
                continue
            }
            if t.hasPrefix("```") { flush(); code = []; continue }
            if t.isEmpty {
                flush()
                // One empty line just separates blocks; keep any more so the spacing typed shows.
                var run = 1
                while i + run < lines.count, lines[i + run].trimmingCharacters(in: .whitespaces).isEmpty { run += 1 }
                // Trailing empty lines at the end of the note aren't worth showing.
                if run > 1, i + run < lines.count { out.append(.blank(run - 1)) }
                i += run - 1
                continue
            }
            if let img = image(in: t) { flush(); out.append(.image(img.target, img.width)); continue }
            if i + 1 < lines.count, t.contains("|"), isTableSeparator(lines[i + 1]) {
                flush()
                let header = cells(t)
                var rows: [[String]] = []
                var j = i + 2
                while j < lines.count, lines[j].contains("|"), !lines[j].trimmingCharacters(in: .whitespaces).isEmpty {
                    rows.append(cells(lines[j])); j += 1
                }
                out.append(.table(header, rows))
                i = j - 1
                continue
            }
            if t.hasPrefix(">") {
                if !paragraph.isEmpty { out.append(.paragraph(paragraph.joined(separator: "\n"))); paragraph = [] }
                quote.append(String(t.dropFirst()).trimmingCharacters(in: .whitespaces))
                continue
            }
            if !quote.isEmpty { out.append(.quote(quote.joined(separator: "\n"))); quote = [] }
            if t == "---" || t == "***" || t == "___" { flush(); out.append(.rule); continue }
            if let m = t.range(of: #"^#{1,6} "#, options: .regularExpression) {
                flush()
                out.append(.heading(t[m].count - 1, String(t[m.upperBound...])))
                continue
            }
            if let m = t.range(of: #"^[-*+] "#, options: .regularExpression) {
                flush()
                let indent = (line.prefix { $0 == " " || $0 == "\t" }.reduce(0) { $0 + ($1 == "\t" ? 4 : 1) }) / 2
                var rest = String(t[m.upperBound...])
                var task: Bool? = nil
                if rest.hasPrefix("[ ] ") { task = false; rest.removeFirst(4) }
                else if rest.lowercased().hasPrefix("[x] ") { task = true; rest.removeFirst(4) }
                out.append(.bullet(indent, rest, task))
                continue
            }
            if let m = t.range(of: #"^\d+[.)] "#, options: .regularExpression) {
                flush()
                out.append(.numbered(String(t[m]).trimmingCharacters(in: .whitespaces), String(t[m.upperBound...])))
                continue
            }
            paragraph.append(t)
        }
        if let code { out.append(.code(code.joined(separator: "\n"))) }
        flush()
        return out
    }

    private static func properties(_ lines: [String]) -> [(String, String)] {
        var pairs: [(String, String)] = []
        for line in lines {
            if line.hasPrefix("  - ") || line.hasPrefix("- "), let last = pairs.popLast() {
                let item = line.trimmingCharacters(in: CharacterSet(charactersIn: " -")).trimmingCharacters(in: CharacterSet(charactersIn: "\""))
                pairs.append((last.0, last.1.isEmpty ? item : last.1 + ", " + item))
            } else if let colon = line.firstIndex(of: ":") {
                let key = String(line[..<colon]).trimmingCharacters(in: .whitespaces)
                let value = String(line[line.index(after: colon)...]).trimmingCharacters(in: .whitespaces)
                    .trimmingCharacters(in: CharacterSet(charactersIn: "\""))
                    .replacingOccurrences(of: "\\\"", with: "\"")
                pairs.append((key, value))
            }
        }
        return pairs
    }

    /// A line that is only a picture: ![[name.png]], ![[name.png|400]] or ![alt](path).
    static func image(in line: String) -> (target: String, width: CGFloat?)? {
        let t = line.trimmingCharacters(in: .whitespaces)
        if let m = t.firstMatch(of: #/^!\[\[([^\]|]+)(?:\|(\d+)(?:x\d+)?)?\]\]$/#) {
            return (String(m.1).trimmingCharacters(in: .whitespaces), m.2.flatMap { Double($0) }.map { CGFloat($0) })
        }
        if let m = t.firstMatch(of: #/^!\[([^\]]*)\]\(<?([^)>]+?)>?\)$/#) {
            let alt = String(m.1)
            return (String(m.2).trimmingCharacters(in: .whitespaces), Double(alt.split(separator: "|").last ?? "").map { CGFloat($0) })
        }
        return nil
    }

    static func isTableSeparator(_ line: String) -> Bool {
        line.range(of: #"^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$"#, options: .regularExpression) != nil
            && line.contains("-")
    }

    static func cells(_ line: String) -> [String] {
        var t = line.trimmingCharacters(in: .whitespaces)
        if t.hasPrefix("|") { t.removeFirst() }
        if t.hasSuffix("|") && !t.hasSuffix("\\|") { t.removeLast() }
        var out: [String] = [], cur = "", escaped = false
        for ch in t {
            if escaped { cur.append(ch); escaped = false; continue }
            if ch == "\\" { escaped = true; continue }
            if ch == "|" { out.append(cur.trimmingCharacters(in: .whitespaces)); cur = "" } else { cur.append(ch) }
        }
        out.append(cur.trimmingCharacters(in: .whitespaces))
        return out
    }

    /// The picture file for an embed, looked up next to the note, in Notes/attachments/ and in the
    /// folder above Notes (when the vault is the whole Weekly Papers folder). Web pictures aren't fetched.
    static func resolveImage(_ target: String, notesFolder: URL) -> URL? {
        guard !target.contains("://") else { return nil }
        let path = target.removingPercentEncoding ?? target
        let fm = FileManager.default
        let name = (path as NSString).lastPathComponent
        let candidates = [notesFolder.appendingPathComponent(path),
                          notesFolder.appendingPathComponent("attachments").appendingPathComponent(name),
                          notesFolder.appendingPathComponent(name),
                          notesFolder.deletingLastPathComponent().appendingPathComponent(path)]
        return candidates.first { fm.fileExists(atPath: $0.path) }
    }

    // MARK: Pictures (cached)

    private static let imageCache = NSCache<NSString, PlatformImage>()

    static func loadImage(_ url: URL) -> PlatformImage? {
        let mod = (try? url.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate)?.timeIntervalSince1970 ?? 0
        let key = "\(url.path)#\(mod)" as NSString
        if let img = imageCache.object(forKey: key) { return img }
        #if os(macOS)
        guard let img = PlatformImage(contentsOf: url), img.size.width > 0 else { return nil }
        // Pixel size, not the DPI-scaled point size (screenshots are 144 dpi).
        if let rep = img.representations.first, rep.pixelsWide > 0 {
            let scale = NSScreen.main?.backingScaleFactor ?? 2
            img.size = CGSize(width: CGFloat(rep.pixelsWide) / scale, height: CGFloat(rep.pixelsHigh) / scale)
        }
        #else
        // Shown at pixels ÷ 2, like the Mac (pictures and handwriting are made at 2×).
        guard let raw = UIImage(contentsOfFile: url.path), let cg = raw.cgImage else { return nil }
        let img = UIImage(cgImage: cg, scale: 2, orientation: raw.imageOrientation)
        #endif
        imageCache.setObject(img, forKey: key)
        return img
    }

    /// The size a picture is shown at: its own size, the width asked for, or the space available.
    static func displaySize(_ image: PlatformImage, requested: CGFloat?, maxWidth: CGFloat, maxHeight: CGFloat = .greatestFiniteMagnitude) -> CGSize {
        var w = min(requested ?? image.size.width, maxWidth)
        var h = w * image.size.height / max(image.size.width, 1)
        if h > maxHeight { h = maxHeight; w = h * image.size.width / max(image.size.height, 1) }
        return CGSize(width: max(w, 1).rounded(), height: max(h, 1).rounded())
    }

    // MARK: Styled text (PDF export, tables)

    struct Style {
        var font: PlatformFont
        var text: PlatformColor
        var secondary: PlatformColor
        var accent: PlatformColor
        var border: PlatformColor
        var headerBG: PlatformColor
        var codeBG: PlatformColor
        var markBG: PlatformColor
    }

    /// One line of Markdown with **bold**, *italic*, `code`, ~~strike~~, ==highlight==, links and [[wiki links]].
    static func inline(_ s: String, style: Style, font: PlatformFont? = nil, color: PlatformColor? = nil) -> NSAttributedString {
        let base = font ?? style.font
        let fg = color ?? style.text
        let wiki = s.replacingOccurrences(of: #"\[\[([^\]|]+)\|([^\]]+)\]\]"#, with: "$2", options: .regularExpression)
            .replacingOccurrences(of: #"\[\[(?:[^\]]*/)?([^\]]+?)(?:\.md)?\]\]"#, with: "$1", options: .regularExpression)
        let out = NSMutableAttributedString()
        // ==highlight== isn't standard Markdown: split it out first.
        var rest = Substring(wiki)
        while !rest.isEmpty {
            if let m = rest.firstMatch(of: #/==(\S(?:.*?\S)?)==/#) {
                out.append(markdownRun(String(rest[..<m.range.lowerBound]), base: base, fg: fg, style: style))
                let marked = NSMutableAttributedString(attributedString: markdownRun(String(m.1), base: base, fg: fg, style: style))
                marked.addAttribute(.backgroundColor, value: style.markBG, range: NSRange(location: 0, length: marked.length))
                out.append(marked)
                rest = rest[m.range.upperBound...]
            } else {
                out.append(markdownRun(String(rest), base: base, fg: fg, style: style)); break
            }
        }
        return out
    }

    private static func markdownRun(_ s: String, base: PlatformFont, fg: PlatformColor, style: Style) -> NSAttributedString {
        guard !s.isEmpty else { return NSAttributedString() }
        let parsed = (try? AttributedString(markdown: s, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(s)
        let out = NSMutableAttributedString()
                for run in parsed.runs {
            let piece = String(parsed[run.range].characters)
            var font = base
            var attrs: [NSAttributedString.Key: Any] = [.foregroundColor: fg]
            if let intent = run.inlinePresentationIntent {
                if intent.contains(.stronglyEmphasized) { font = font.adding(bold: true) }
                if intent.contains(.emphasized) { font = font.adding(italic: true) }
                if intent.contains(.code) {
                    font = .monospacedSystemFont(ofSize: base.pointSize - 1, weight: .regular)
                    attrs[.backgroundColor] = style.codeBG
                }
                if intent.contains(.strikethrough) { attrs[.strikethroughStyle] = NSUnderlineStyle.single.rawValue }
            }
            if let link = run.link {
                attrs[.link] = link
                attrs[.foregroundColor] = style.accent
            }
            attrs[.font] = font
            out.append(NSAttributedString(string: piece, attributes: attrs))
        }
        return out
    }

    /// A Markdown table as a real table (TextKit text table), for the PDF and the Live editor.
    static func table(header: [String], rows: [[String]], style: Style, fullWidth: Bool = false) -> NSAttributedString {
        let columns = max(header.count, rows.map(\.count).max() ?? 0, 1)
        let table = NSTextTable()
        table.numberOfColumns = columns
        table.collapsesBorders = true
        #if os(macOS)
        table.layoutAlgorithm = .automaticLayoutAlgorithm
        if fullWidth { table.setContentWidth(100, type: .percentageValueType) }
        #else
        table.layoutAlgorithm = .automatic
        if fullWidth { table.setContentWidth(100, type: .percentage) }
        #endif
        let out = NSMutableAttributedString()
        let bold = style.font.adding(bold: true)
        for (r, row) in ([header] + rows).enumerated() {
            for c in 0..<columns {
                let block = NSTextTableBlock(table: table, startingRow: r, rowSpan: 1, startingColumn: c, columnSpan: 1)
                block.setBorderColor(style.border)
                #if os(macOS)
                block.setWidth(0.75, type: .absoluteValueType, for: .border)
                block.setWidth(5, type: .absoluteValueType, for: .padding, edge: .minX)
                block.setWidth(5, type: .absoluteValueType, for: .padding, edge: .maxX)
                block.setWidth(3, type: .absoluteValueType, for: .padding, edge: .minY)
                block.setWidth(3, type: .absoluteValueType, for: .padding, edge: .maxY)
                #else
                block.setWidth(0.75, type: .absolute, for: .border)
                block.setWidth(4, type: .absolute, for: .padding)
                #endif
                if r == 0 { block.backgroundColor = style.headerBG }
                let p = NSMutableParagraphStyle()
                p.textBlocks = [block]
                let cell = NSMutableAttributedString(attributedString: inline(c < row.count ? row[c] : "", style: style,
                                                                              font: r == 0 ? bold : style.font))
                cell.append(NSAttributedString(string: "\n", attributes: [.font: style.font]))
                cell.addAttribute(.paragraphStyle, value: p, range: NSRange(location: 0, length: cell.length))
                out.append(cell)
            }
        }
        return out
    }

    private static let tableCache = NSCache<NSString, PlatformImage>()

    /// A table drawn as a picture (Live editor, when the cursor isn't in it).
    static func tableImage(source: String, header: [String], rows: [[String]], style: Style, maxWidth: CGFloat, key: String) -> PlatformImage? {
        let cacheKey = "\(key)#\(Int(maxWidth))#\(source)" as NSString
        if let img = tableCache.object(forKey: cacheKey) { return img }
        let storage = NSTextStorage(attributedString: table(header: header, rows: rows, style: style))
        let lm = NSLayoutManager()
        storage.addLayoutManager(lm)
        let container = NSTextContainer(size: CGSize(width: maxWidth, height: .greatestFiniteMagnitude))
        container.lineFragmentPadding = 0
        lm.addTextContainer(container)
        let glyphs = lm.glyphRange(for: container)
        let used = lm.usedRect(for: container)
        guard used.width > 1, used.height > 1 else { return nil }
        let size = CGSize(width: ceil(min(used.maxX, maxWidth)) + 1, height: ceil(used.maxY) + 1)
        #if os(macOS)
        let img = PlatformImage(size: size, flipped: true) { _ in
            _ = storage   // the layout manager only holds its text weakly: keep it alive with the picture
            lm.drawBackground(forGlyphRange: glyphs, at: .zero)
            lm.drawGlyphs(forGlyphRange: glyphs, at: .zero)
            return true
        }
        #else
        let img = UIGraphicsImageRenderer(size: size).image { _ in
            lm.drawBackground(forGlyphRange: glyphs, at: .zero)
            lm.drawGlyphs(forGlyphRange: glyphs, at: .zero)
        }
        #endif
        tableCache.setObject(img, forKey: cacheKey)
        return img
    }
}
