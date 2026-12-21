import Foundation
#if os(macOS)
import AppKit
import PDFKit

/// A note as PDF pages: white pages, the note's text with its pictures and tables, and a footer on each
/// page ("Weekly Papers notes · … · page 1 of 3"). The footer marks the pages, so "Add notes to paper"
/// can find and replace the pages it added before instead of adding a second copy.
enum NotesPDF {
    /// Text in the footer of every notes page; used to find them again in the paper.
    static let marker = "Weekly Papers notes"

    static let printStyle = NoteMarkdown.Style(
        font: .systemFont(ofSize: 10.5),
        text: NSColor(hex: 0x1F2329),
        secondary: NSColor(hex: 0x5F6672),
        accent: NSColor(hex: 0xB0325A),
        border: NSColor(hex: 0xB9BEC6),
        headerBG: NSColor(hex: 0xEEF0F3),
        codeBG: NSColor(hex: 0xF0F1F3),
        markBG: NSColor(hex: 0xFFE27A, alpha: 0.7))

    struct Page { var size: CGSize; var margins = NSEdgeInsets(top: 56, left: 62, bottom: 60, right: 62) }

    /// PDF data for a note. `title` goes in the footer.
    static func render(markdown: String, notesFolder: URL, title: String, page: Page) -> Data {
        let contentSize = CGSize(width: page.size.width - page.margins.left - page.margins.right,
                                 height: page.size.height - page.margins.top - page.margins.bottom)
        let text = attributed(markdown, notesFolder: notesFolder, contentSize: contentSize)

        let storage = NSTextStorage(attributedString: text)
        let lm = NSLayoutManager()
        storage.addLayoutManager(lm)
        var containers: [NSTextContainer] = []
        while containers.count < 400 {
            let c = NSTextContainer(size: contentSize)
            c.lineFragmentPadding = 0
            lm.addTextContainer(c)
            let range = lm.glyphRange(for: c)
            if range.length == 0 {   // nothing more fits (or nothing left)
                lm.removeTextContainer(at: lm.textContainers.count - 1)
                break
            }
            containers.append(c)
            if NSMaxRange(range) >= lm.numberOfGlyphs { break }
        }
        if containers.isEmpty {   // empty note: one blank page with the footer
            let c = NSTextContainer(size: contentSize); lm.addTextContainer(c); containers.append(c)
        }

        let data = NSMutableData()
        var box = CGRect(origin: .zero, size: page.size)
        guard let consumer = CGDataConsumer(data: data as CFMutableData),
              let ctx = CGContext(consumer: consumer, mediaBox: &box, [kCGPDFContextCreator: "Weekly Papers"] as CFDictionary) else { return Data() }
        let shortTitle = title.count > 70 ? String(title.prefix(68)) + "…" : title
        for (i, c) in containers.enumerated() {
            ctx.beginPDFPage(nil)
            ctx.saveGState()
            ctx.translateBy(x: 0, y: page.size.height)
            ctx.scaleBy(x: 1, y: -1)
            NSGraphicsContext.saveGraphicsState()
            NSGraphicsContext.current = NSGraphicsContext(cgContext: ctx, flipped: true)
            let range = lm.glyphRange(for: c)
            let origin = CGPoint(x: page.margins.left, y: page.margins.top)
            lm.drawBackground(forGlyphRange: range, at: origin)
            lm.drawGlyphs(forGlyphRange: range, at: origin)

            let footer = NSAttributedString(string: "\(marker)  ·  \(shortTitle)  ·  page \(i + 1) of \(containers.count)",
                                            attributes: [.font: NSFont.systemFont(ofSize: 7.5), .foregroundColor: NSColor(hex: 0x8A9099)])
            let y = page.size.height - page.margins.bottom + 26
            NSBezierPath.defaultLineWidth = 0.5
            NSColor(hex: 0xD5D8DD).setStroke()
            NSBezierPath.strokeLine(from: CGPoint(x: page.margins.left, y: y - 6), to: CGPoint(x: page.size.width - page.margins.right, y: y - 6))
            footer.draw(at: CGPoint(x: page.margins.left, y: y))
            NSGraphicsContext.restoreGraphicsState()
            ctx.restoreGState()
            ctx.endPDFPage()
        }
        ctx.closePDF()
        return data as Data
    }

    // MARK: Building the text

    static func attributed(_ markdown: String, notesFolder: URL, contentSize: CGSize) -> NSAttributedString {
        let st = printStyle
        let out = NSMutableAttributedString()
        func para(spacingBefore: CGFloat = 0, after: CGFloat = 6, line: CGFloat = 2, indent: CGFloat = 0, head: CGFloat? = nil,
                  blocks: [NSTextBlock] = [], tabs: [CGFloat] = []) -> NSParagraphStyle {
            // Plain blocks (quote bar, code background, rule) only draw with a width set.
            for b in blocks where !(b is NSTextTableBlock) { b.setContentWidth(100, type: .percentageValueType) }
            let p = NSMutableParagraphStyle()
            p.paragraphSpacingBefore = spacingBefore; p.paragraphSpacing = after; p.lineSpacing = line
            p.firstLineHeadIndent = indent; p.headIndent = head ?? indent
            p.textBlocks = blocks
            p.tabStops = tabs.map { NSTextTab(textAlignment: .left, location: $0) }
            return p
        }
        func add(_ s: NSAttributedString, _ p: NSParagraphStyle) {
            let m = NSMutableAttributedString(attributedString: s)
            m.append(NSAttributedString(string: "\n", attributes: [.font: st.font]))
            m.addAttribute(.paragraphStyle, value: p, range: NSRange(location: 0, length: m.length))
            out.append(m)
        }

        for block in NoteMarkdown.blocks(markdown) {
            switch block {
            case .properties(let pairs):
                // A quiet line with the paper's details (the title is the note's own heading).
                let keep = ["journal", "date", "doi"]
                let bits = keep.compactMap { k in pairs.first { $0.0 == k }?.1 }.filter { !$0.isEmpty }
                var line = bits.joined(separator: "  ·  ")
                if let authors = pairs.first(where: { $0.0 == "authors" })?.1, !authors.isEmpty {
                    let names = authors.components(separatedBy: ", ")
                    let a = names.count > 4 ? names.prefix(3).joined(separator: ", ") + " et al." : authors
                    line = line.isEmpty ? a : a + "\n" + line
                }
                if !line.isEmpty {
                    add(NSAttributedString(string: line, attributes: [.font: NSFont.systemFont(ofSize: 8.5), .foregroundColor: st.secondary]),
                        para(after: 10))
                }
            case .heading(let level, let s):
                let size: CGFloat = [19, 15, 12.5, 11.5, 11, 10.5][level - 1]
                let font = level <= 2 ? (NSFont(name: "Charter-Bold", size: size) ?? .boldSystemFont(ofSize: size))
                                      : NSFont.systemFont(ofSize: size, weight: .semibold)
                add(NoteMarkdown.inline(s, style: st, font: font), para(spacingBefore: level <= 2 ? 10 : 6, after: 4))
            case .paragraph(let s):
                add(NoteMarkdown.inline(s, style: st), para(after: 6, line: 2.5))
            case .bullet(let indent, let s, let task):
                let left = CGFloat(indent) * 16
                let mark = task == nil ? "•" : (task! ? "☑" : "☐")
                let line = NSMutableAttributedString(string: "\(mark)\t", attributes: [.font: st.font, .foregroundColor: st.accent])
                line.append(NoteMarkdown.inline(s, style: st, color: task == true ? st.secondary : nil))
                if task == true { line.addAttribute(.strikethroughStyle, value: NSUnderlineStyle.single.rawValue, range: NSRange(location: 2, length: line.length - 2)) }
                add(line, para(after: 3, indent: left, head: left + 14, tabs: [left + 14]))
            case .numbered(let n, let s):
                let line = NSMutableAttributedString(string: "\(n)\t", attributes: [.font: st.font, .foregroundColor: st.accent])
                line.append(NoteMarkdown.inline(s, style: st))
                add(line, para(after: 3, head: 14, tabs: [14]))
            case .quote(let s):
                let b = NSTextBlock()
                b.setWidth(2.5, type: .absoluteValueType, for: .border, edge: .minX)
                b.setBorderColor(st.accent.withAlphaComponent(0.7), for: .minX)
                b.setWidth(9, type: .absoluteValueType, for: .padding, edge: .minX)
                b.setWidth(2, type: .absoluteValueType, for: .padding, edge: .minY)
                b.setWidth(2, type: .absoluteValueType, for: .padding, edge: .maxY)
                let italic = NSFontManager.shared.convert(st.font, toHaveTrait: .italicFontMask)
                add(NoteMarkdown.inline(s.replacingOccurrences(of: "\n", with: " "), style: st, font: italic, color: st.secondary),
                    para(spacingBefore: 2, after: 8, line: 2.5, blocks: [b]))
            case .code(let s):
                let b = NSTextBlock()
                b.backgroundColor = st.codeBG
                b.setWidth(7, type: .absoluteValueType, for: .padding)
                b.setWidth(8, type: .absoluteValueType, for: .margin, edge: .maxY)
                add(NSAttributedString(string: s, attributes: [.font: NSFont.monospacedSystemFont(ofSize: 9, weight: .regular), .foregroundColor: st.text]),
                    para(after: 8, line: 1.5, blocks: [b]))
            case .blank(let n):
                add(NSAttributedString(string: String(repeating: "\n", count: n - 1), attributes: [.font: st.font]), para())
            case .rule:
                let b = NSTextBlock()
                b.setWidth(0.75, type: .absoluteValueType, for: .border, edge: .maxY)
                b.setBorderColor(st.border, for: .maxY)
                add(NSAttributedString(string: " ", attributes: [.font: NSFont.systemFont(ofSize: 4)]), para(after: 8, blocks: [b]))
            case .image(let target, let width):
                if let url = NoteMarkdown.resolveImage(target, notesFolder: notesFolder), let img = NoteMarkdown.loadImage(url) {
                    let size = NoteMarkdown.displaySize(img, requested: width, maxWidth: contentSize.width, maxHeight: contentSize.height * 0.85)
                    let att = NSTextAttachment()
                    att.image = img
                    att.bounds = CGRect(origin: .zero, size: size)
                    add(NSAttributedString(attachment: att), para(spacingBefore: 4, after: 10, line: 0))
                } else {
                    add(NSAttributedString(string: "[Picture not found: \(target)]",
                                           attributes: [.font: NSFont.systemFont(ofSize: 9), .foregroundColor: st.secondary]), para())
                }
            case .table(let header, let rows):
                out.append(NoteMarkdown.table(header: header, rows: rows, style: st))
                // A little space after the table.
                out.append(NSAttributedString(string: "\n", attributes: [.font: NSFont.systemFont(ofSize: 4), .paragraphStyle: para(after: 4)]))
            }
        }
        return out
    }

    // MARK: Pages in the paper

    /// Removes the notes pages added before (found by their footer, from the end of the paper) and adds
    /// the new ones at the end. Returns how many old pages were replaced.
    @discardableResult
    static func replaceNotesPages(in doc: PDFDocument, with notes: PDFDocument?) -> Int {
        var removed = 0
        while doc.pageCount > 1, let last = doc.page(at: doc.pageCount - 1), isNotesPage(last) {
            doc.removePage(at: doc.pageCount - 1)
            removed += 1
        }
        if let notes {
            for i in 0..<notes.pageCount {
                if let p = notes.page(at: i)?.copy() as? PDFPage { doc.insert(p, at: doc.pageCount) }
            }
        }
        return removed
    }

    static func isNotesPage(_ page: PDFPage) -> Bool { (page.string ?? "").contains(marker) }

    static func notesPageCount(in doc: PDFDocument) -> Int {
        var n = 0
        while n < doc.pageCount - 1, let p = doc.page(at: doc.pageCount - 1 - n), isNotesPage(p) { n += 1 }
        return n
    }
}


extension Library {
    /// Puts the note at the end of the paper's PDF as pages, replacing notes pages added before
    /// (`markdown` nil: only removes them). Uses the open reader's PDF when there is one, so the change
    /// shows straight away and goes through its normal saving.
    func attachNotesPages(to p: Paper, markdown: String?, markup: PDFMarkup?) async throws -> (removed: Int, added: Int) {
        func notesDoc(size: CGSize) -> PDFDocument? {
            guard let markdown else { return nil }
            return PDFDocument(data: NotesPDF.render(markdown: markdown, notesFolder: notesFolder, title: p.title, page: .init(size: size)))
        }
        func size(of doc: PDFDocument) -> CGSize { doc.page(at: 0)?.bounds(for: .mediaBox).size ?? NSPrintInfo.shared.paperSize }

        if let markup, let doc = markup.view?.document {
            let notes = notesDoc(size: size(of: doc))
            let removed = markup.replaceNotesPages(with: notes)
            await markup.flush()
            return (removed, notes?.pageCount ?? 0)
        }
        guard let file = readableFile(for: p) else {
            throw NSError(domain: "Notes", code: 1, userInfo: [NSLocalizedDescriptionKey: "This paper has no PDF yet. Get its PDF first, then add the notes."])
        }
        guard let doc = PDFDocument(url: file) else {
            throw NSError(domain: "Notes", code: 2, userInfo: [NSLocalizedDescriptionKey: "Couldn't open the paper's PDF."])
        }
        let notes = notesDoc(size: size(of: doc))
        let removed = NotesPDF.replaceNotesPages(in: doc, with: notes)
        guard removed > 0 || notes != nil else { return (0, 0) }
        guard let data = doc.dataRepresentation() else {
            throw NSError(domain: "Notes", code: 3, userInfo: [NSLocalizedDescriptionKey: "Couldn't write the paper's PDF."])
        }
        try data.write(to: file, options: .atomic)
        return (removed, notes?.pageCount ?? 0)
    }
}
#endif
