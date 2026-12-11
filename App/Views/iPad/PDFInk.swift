import SwiftUI
import PDFKit

#if os(iOS)
import UIKit
import PencilKit

/// Writing on PDF pages with the Apple Pencil. While Pencil mode is on, each visible page has a
/// PencilKit canvas over it (Apple's pen, marker, eraser, lasso and ruler in the tool picker). When
/// you leave Pencil mode, scroll a page away or close the paper, its strokes are saved into the PDF as
/// standard ink annotations, so the Mac, Preview and other PDF apps show them. Opening Pencil mode
/// again turns a page's saved ink back into strokes you can erase or add to.
///
/// Every stroke becomes an ink annotation named "wp-ink<session>-<n>" (marker strokes "-m<n>"): one
/// session per page per visit, listed as one "Drawing" in the marks list (and erasable on the Mac too).
/// PDFKit ignores an ink annotation's opacity when drawing, so marker strokes are `MarkerInk`, which
/// draws itself see-through; PDFKit saves that drawing into the file, so other apps show it the same.
@MainActor
final class PDFInk: NSObject, PDFPageOverlayViewProvider, PKCanvasViewDelegate {
    weak var markup: PDFMarkup?
    private(set) var isDrawing = false
    private let toolPicker = PKToolPicker()
    /// The canvas over each page currently on screen.
    private var canvases: [ObjectIdentifier: (canvas: PKCanvasView, page: PDFPage)] = [:]
    /// Pages whose strokes changed since they were loaded (only those are written back).
    private var edited: Set<ObjectIdentifier> = []

    /// Finger drawing (Settings): otherwise only the Pencil draws, and fingers scroll and zoom.
    static let fingerKey = "pencilFingerDrawing"
    private var policy: PKCanvasViewDrawingPolicy {
        UserDefaults.standard.bool(forKey: Self.fingerKey) ? .anyInput : .pencilOnly
    }

    override init() {
        super.init()
        toolPicker.selectedToolItem = PKToolPickerInkingItem(type: .pen, color: .black, width: 2)
    }

    func setDrawing(_ on: Bool) {
        guard on != isDrawing else { return }
        isDrawing = on
        if !on { commitAll() }
        (markup?.view as? PDFView)?.isInMarkupMode = on
        for (_, entry) in canvases { configure(entry.canvas) }
        // Strokes set while PDFKit is still switching into markup mode are sometimes never drawn,
        // so load once that has settled, and set them again a moment later in case.
        if on {
            DispatchQueue.main.async { [weak self] in self?.loadVisible() }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { [weak self] in self?.redrawVisible() }
        }
        if on, let first = canvases.values.first?.canvas {
            toolPicker.setVisible(true, forFirstResponder: first)
            first.becomeFirstResponder()
        } else {
            for (_, entry) in canvases { toolPicker.setVisible(false, forFirstResponder: entry.canvas); entry.canvas.resignFirstResponder() }
        }
    }

    private func loadVisible() {
        guard isDrawing else { return }
        for (_, entry) in canvases { load(entry.page, into: entry.canvas) }
    }

    private func redrawVisible() {
        guard isDrawing else { return }
        for (key, entry) in canvases {
            let wasEdited = edited.contains(key)   // setting the same strokes isn't an edit
            let drawing = entry.canvas.drawing
            entry.canvas.drawing = drawing
            entry.canvas.setNeedsDisplay()
            if !wasEdited { edited.remove(key) }
        }
    }

    private func configure(_ canvas: PKCanvasView) {
        canvas.isUserInteractionEnabled = isDrawing
        canvas.drawingPolicy = policy
    }

    // MARK: PDFPageOverlayViewProvider

    func pdfView(_ view: PDFView, overlayViewFor page: PDFPage) -> UIView? {
        let key = ObjectIdentifier(page)
        if let existing = canvases[key] { return existing.canvas }
        let canvas = PKCanvasView()
        canvas.backgroundColor = .clear
        canvas.isOpaque = false
        canvas.delegate = self
        canvas.isScrollEnabled = false
        // Otherwise the page's own drawing can end up over the strokes when PDFKit redraws it.
        canvas.layer.zPosition = 1
        toolPicker.addObserver(canvas)
        configure(canvas)
        canvases[key] = (canvas, page)
        if isDrawing {
            DispatchQueue.main.async { [weak self] in
                guard let self else { return }
                self.load(page, into: canvas)
                self.toolPicker.setVisible(true, forFirstResponder: canvas)
                canvas.becomeFirstResponder()
            }
        }
        return canvas
    }

    func pdfView(_ pdfView: PDFView, willEndDisplayingOverlayView overlayView: UIView, for page: PDFPage) {
        let key = ObjectIdentifier(page)
        guard let entry = canvases[key] else { return }
        commit(page, from: entry.canvas)
        toolPicker.removeObserver(entry.canvas)
        canvases[key] = nil
    }

    func canvasViewDrawingDidChange(_ canvasView: PKCanvasView) {
        guard isDrawing, let entry = canvases.first(where: { $0.value.canvas === canvasView }) else { return }
        edited.insert(entry.key)
    }

    // MARK: Saved ink ↔ strokes

    private static let namePrefix = "wp-ink"

    private static func isOurInk(_ a: PDFAnnotation) -> Bool {
        (a.type ?? "").replacingOccurrences(of: "/", with: "") == "Ink"
            && ((a.value(forAnnotationKey: .name) as? String) ?? "").hasPrefix(namePrefix)
    }

    private static func isMarker(_ a: PDFAnnotation) -> Bool {
        ((a.value(forAnnotationKey: .name) as? String) ?? "").split(separator: "-").last?.hasPrefix("m") == true
    }

    /// Shows the page's saved ink as editable strokes (the annotations are hidden meanwhile).
    private func load(_ page: PDFPage, into canvas: PKCanvasView) {
        let box = page.bounds(for: .mediaBox)
        let scale = canvasScale(canvas, page: page)
        var strokes: [PKStroke] = []
        for a in page.annotations where Self.isOurInk(a) {
            a.shouldDisplay = false
            // Each stroke as page points (PDF: y up) plus its width.
            var lines: [(points: [CGPoint], width: CGFloat)] = []
            // A marker drawn in PencilKit has its colour at 80% and its chisel nib turned across the
            // line; without the same, a reloaded marker looks thin and solid.
            let marker = Self.isMarker(a)
            let ink = PKInk(marker ? .marker : .pen, color: a.color.withAlphaComponent(marker ? 0.8 : 1))
            let width = a.border?.lineWidth ?? 2
            for path in a.paths ?? [] {
                var points: [CGPoint] = []
                path.cgPath.applyWithBlock { el in
                    let e = el.pointee
                    switch e.type {
                    case .moveToPoint, .addLineToPoint: points.append(e.points[0])
                    case .addQuadCurveToPoint: points.append(e.points[1])
                    case .addCurveToPoint: points.append(e.points[2])
                    default: break
                    }
                }
                // Ink paths are relative to the annotation's bounds.
                lines.append((points.map { CGPoint(x: a.bounds.minX + $0.x, y: a.bounds.minY + $0.y) }, width))
            }
            for line in lines where !line.points.isEmpty {
                let control = line.points.enumerated().map { i, p in
                    // Page points → canvas points (UIKit: y down).
                    let c = CGPoint(x: (p.x - box.minX) / scale.x, y: (box.maxY - p.y) / scale.y)
                    return PKStrokePoint(location: c, timeOffset: TimeInterval(i) * 0.01,
                                         size: CGSize(width: line.width / scale.x, height: line.width / scale.x),
                                         opacity: marker ? 1.5 : 1, force: 1, azimuth: marker ? .pi / 2 : 0,
                                         altitude: .pi / 2)
                }
                strokes.append(PKStroke(ink: ink, path: PKStrokePath(controlPoints: control, creationDate: .now)))
            }
        }
        canvas.drawing = PKDrawing(strokes: strokes)
        edited.remove(ObjectIdentifier(page))
    }

    /// Writes the canvas's strokes back as ink annotations, replacing the page's old ones.
    private func commit(_ page: PDFPage, from canvas: PKCanvasView) {
        let key = ObjectIdentifier(page)
        let old = page.annotations.filter(Self.isOurInk)
        defer {
            for a in old where a.page != nil { a.shouldDisplay = true }
            canvas.drawing = PKDrawing()
        }
        guard edited.contains(key) else { return }
        edited.remove(key)
        let box = page.bounds(for: .mediaBox)
        let scale = canvasScale(canvas, page: page)
        let session = Self.namePrefix + UUID().uuidString.prefix(6).lowercased()
        var made: [PDFAnnotation] = []
        for (n, stroke) in canvas.drawing.strokes.enumerated() {
            let marker = stroke.ink.inkType == .marker || stroke.ink.inkType == .watercolor
            // A marker's nib is a flat chisel: its larger side is the line's width.
            let pts = stroke.path.interpolatedPoints(by: .distance(1.5)).map { p -> (CGPoint, CGFloat) in
                let c = p.location.applying(stroke.transform)
                let size = marker ? max(p.size.width, p.size.height) : p.size.width
                return (CGPoint(x: box.minX + c.x * scale.x, y: box.maxY - c.y * scale.y), size * scale.x)
            }
            guard let first = pts.first else { continue }
            let width = max(pts.map(\.1).reduce(0, +) / CGFloat(pts.count), 0.5)
            var bounds = CGRect(origin: first.0, size: .zero)
            for (p, _) in pts { bounds = bounds.union(CGRect(origin: p, size: .zero)) }
            bounds = bounds.insetBy(dx: -width, dy: -width)
            let path = UIBezierPath()
            path.move(to: CGPoint(x: first.0.x - bounds.minX, y: first.0.y - bounds.minY))
            for (p, _) in pts.dropFirst() { path.addLine(to: CGPoint(x: p.x - bounds.minX, y: p.y - bounds.minY)) }
            if pts.count == 1 { path.addLine(to: CGPoint(x: first.0.x - bounds.minX + 0.1, y: first.0.y - bounds.minY)) }
            path.lineCapStyle = .round
            path.lineJoinStyle = .round
            let a = marker ? MarkerInk(bounds: bounds, forType: .ink, withProperties: nil)
                           : PDFAnnotation(bounds: bounds, forType: .ink, withProperties: nil)
            let border = PDFBorder()
            border.lineWidth = width
            a.border = border
            a.color = stroke.ink.color.withAlphaComponent(1)
            a.add(path)
            a.userName = "Weekly Papers"   // otherwise PDFKit writes the device owner's name into the file
            a.setValue("\(session)-\(marker ? "m" : "")\(n)", forAnnotationKey: .name)
            made.append(a)
        }
        markup?.replaceInk(on: page, old: old, new: made)
    }

    /// Writes every page's pending strokes (leaving Pencil mode, closing, saving).
    func commitAll() {
        for (_, entry) in canvases { commit(entry.page, from: entry.canvas) }
        if isDrawing {   // still drawing: show the saved strokes again for further editing
            for (_, entry) in canvases { load(entry.page, into: entry.canvas) }
        }
    }

    /// Page points per canvas point (the overlay is the page's size, but check rather than assume).
    private func canvasScale(_ canvas: PKCanvasView, page: PDFPage) -> CGPoint {
        let box = page.bounds(for: .mediaBox)
        let w = canvas.bounds.width > 1 ? canvas.bounds.width : box.width
        let h = canvas.bounds.height > 1 ? canvas.bounds.height : box.height
        return CGPoint(x: box.width / w, y: box.height / h)
    }
}
/// A marker stroke: an ink annotation that draws itself see-through (multiply, 40%), so the text
/// underneath stays readable. PDFKit writes this drawing into the file as the annotation's appearance.
final class MarkerInk: PDFAnnotation {
    override func draw(with box: PDFDisplayBox, in context: CGContext) {
        guard shouldDisplay else { return }
        context.saveGState()
        context.setAlpha(0.4)
        context.setBlendMode(.multiply)
        context.setLineCap(.round)
        context.setLineJoin(.round)
        context.setLineWidth(border?.lineWidth ?? 10)
        context.setStrokeColor(color.withAlphaComponent(1).cgColor)
        context.translateBy(x: bounds.minX, y: bounds.minY)
        for p in paths ?? [] {
            context.addPath(p.cgPath)
            context.strokePath()
        }
        context.restoreGState()
    }
}
#endif
