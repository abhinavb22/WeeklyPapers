import SwiftUI
#if os(macOS)
import AppKit
#else
import UIKit
#endif

/// How the reader window arranges two or three panes (the PDF, extra copies of it, the notes).
enum PaneLayout: String, CaseIterable, Identifiable {
    // Two panes
    case sideBySide, stacked
    // Three panes
    case leftFull, rightFull, topFull, bottomFull, columns, rows

    var id: String { rawValue }
    var paneCount: Int { self == .sideBySide || self == .stacked ? 2 : 3 }

    static let two: [PaneLayout] = [.sideBySide, .stacked]
    static let three: [PaneLayout] = [.leftFull, .rightFull, .bottomFull, .topFull, .columns, .rows]
    static let key2 = "paneLayout2", key3 = "paneLayout3"

    var title: String {
        switch self {
        case .sideBySide: "Side by side"
        case .stacked: "Top and bottom"
        case .leftFull: "One left, two stacked on the right"
        case .rightFull: "Two stacked on the left, one right"
        case .topFull: "One on top, two below"
        case .bottomFull: "Two side by side, one below"
        case .columns: "Three columns"
        case .rows: "Three rows"
        }
    }

    /// Where the dividers start (fractions of the window), and the range they can move in.
    var defaults: (Double, Double) {
        switch self {
        case .sideBySide: (0.5, 0.5)
        case .stacked: (0.55, 0.5)
        case .leftFull: (0.5, 0.5)
        case .rightFull: (0.5, 0.5)
        case .topFull: (0.55, 0.5)
        case .bottomFull: (0.6, 0.5)
        case .columns, .rows: (1.0 / 3, 2.0 / 3)
        }
    }

    struct Divider: Identifiable {
        let id: Int            // which fraction it moves (0 or 1)
        let line: CGRect       // zero-width/height line along the boundary
        let vertical: Bool     // a vertical line, dragged sideways
        let span: CGFloat      // the length a fraction is measured against
    }

    /// The frame of each pane (in order) and the dividers, for a given size and divider positions.
    func frames(in size: CGSize, _ f0: Double, _ f1: Double) -> (panes: [CGRect], dividers: [Divider]) {
        let W = size.width, H = size.height
        func vline(_ id: Int, x: CGFloat, y0: CGFloat, y1: CGFloat) -> Divider { Divider(id: id, line: CGRect(x: x, y: y0, width: 0, height: y1 - y0), vertical: true, span: W) }
        func hline(_ id: Int, y: CGFloat, x0: CGFloat, x1: CGFloat) -> Divider { Divider(id: id, line: CGRect(x: x0, y: y, width: x1 - x0, height: 0), vertical: false, span: H) }
        switch self {
        case .sideBySide:
            let x = W * f0
            return ([CGRect(x: 0, y: 0, width: x, height: H), CGRect(x: x, y: 0, width: W - x, height: H)], [vline(0, x: x, y0: 0, y1: H)])
        case .stacked:
            let y = H * f0
            return ([CGRect(x: 0, y: 0, width: W, height: y), CGRect(x: 0, y: y, width: W, height: H - y)], [hline(0, y: y, x0: 0, x1: W)])
        case .leftFull:
            let x = W * f0, y = H * f1
            return ([CGRect(x: 0, y: 0, width: x, height: H), CGRect(x: x, y: 0, width: W - x, height: y), CGRect(x: x, y: y, width: W - x, height: H - y)],
                    [vline(0, x: x, y0: 0, y1: H), hline(1, y: y, x0: x, x1: W)])
        case .rightFull:
            let x = W * f0, y = H * f1
            return ([CGRect(x: 0, y: 0, width: x, height: y), CGRect(x: 0, y: y, width: x, height: H - y), CGRect(x: x, y: 0, width: W - x, height: H)],
                    [vline(0, x: x, y0: 0, y1: H), hline(1, y: y, x0: 0, x1: x)])
        case .topFull:
            let y = H * f0, x = W * f1
            return ([CGRect(x: 0, y: 0, width: W, height: y), CGRect(x: 0, y: y, width: x, height: H - y), CGRect(x: x, y: y, width: W - x, height: H - y)],
                    [hline(0, y: y, x0: 0, x1: W), vline(1, x: x, y0: y, y1: H)])
        case .bottomFull:
            let y = H * f0, x = W * f1
            return ([CGRect(x: 0, y: 0, width: x, height: y), CGRect(x: x, y: 0, width: W - x, height: y), CGRect(x: 0, y: y, width: W, height: H - y)],
                    [hline(0, y: y, x0: 0, x1: W), vline(1, x: x, y0: 0, y1: y)])
        case .columns:
            let a = W * f0, b = W * f1
            return ([CGRect(x: 0, y: 0, width: a, height: H), CGRect(x: a, y: 0, width: b - a, height: H), CGRect(x: b, y: 0, width: W - b, height: H)],
                    [vline(0, x: a, y0: 0, y1: H), vline(1, x: b, y0: 0, y1: H)])
        case .rows:
            let a = H * f0, b = H * f1
            return ([CGRect(x: 0, y: 0, width: W, height: a), CGRect(x: 0, y: a, width: W, height: b - a), CGRect(x: 0, y: b, width: W, height: H - b)],
                    [hline(0, y: a, x0: 0, x1: W), hline(1, y: b, x0: 0, x1: W)])
        }
    }

    /// Keeps dividers inside the window and (for columns/rows) apart.
    func clamp(_ f0: Double, _ f1: Double) -> (Double, Double) {
        let lo = 0.15, hi = 0.85
        if self == .columns || self == .rows {
            let a = min(max(f0, lo), hi - lo)
            return (a, min(max(f1, a + lo), hi))
        }
        return (min(max(f0, lo), hi), min(max(f1, lo), hi))
    }

    /// A small picture of the layout for menus and the toolbar (a template image, so it follows the theme).
    var icon: PlatformImage {
        let size = CGSize(width: 18, height: 14)
        let (f0, f1) = defaults
        let draw: (CGRect, CGContext) -> Void = { rect, ctx in
            let box = rect.insetBy(dx: 1, dy: 1)
            ctx.setStrokeColor(CGColor(gray: 0, alpha: 1))
            ctx.setLineWidth(1.2)
            ctx.addPath(CGPath(roundedRect: box, cornerWidth: 2, cornerHeight: 2, transform: nil))
            ctx.strokePath()
            for d in frames(in: box.size, f0, f1).dividers {
                ctx.move(to: CGPoint(x: box.minX + d.line.minX, y: box.minY + d.line.minY))
                ctx.addLine(to: CGPoint(x: box.minX + d.line.maxX, y: box.minY + d.line.maxY))
                ctx.strokePath()
            }
        }
        #if os(macOS)
        let img = NSImage(size: size, flipped: true) { rect in
            if let ctx = NSGraphicsContext.current?.cgContext { draw(rect, ctx) }
            return true
        }
        img.isTemplate = true
        return img
        #else
        return UIGraphicsImageRenderer(size: size).image { r in draw(CGRect(origin: .zero, size: size), r.cgContext) }
            .withRenderingMode(.alwaysTemplate)
        #endif
    }
}

/// One pane: a stable id (so a pane keeps its scroll and zoom when the layout changes) and its view.
struct PaneItem: Identifiable {
    let id: String
    let view: AnyView
}

/// Places one to three panes with the chosen layout. Every pane stays the same view whatever the layout
/// (only its frame changes), so PDFs keep their page and zoom. Drag a divider to resize (remembered per
/// layout); double-click it to reset.
struct PaneArea: View {
    let panes: [PaneItem]
    @AppStorage(PaneLayout.key2) private var layout2 = PaneLayout.defaultTwo
    @AppStorage(PaneLayout.key3) private var layout3 = PaneLayout.leftFull
    @State private var fractions: [String: (Double, Double)] = [:]
    @State private var dragStart: (Double, Double)?

    private var layout: PaneLayout? {
        switch panes.count {
        case 2: layout2
        case 3: layout3
        default: nil
        }
    }

    var body: some View {
        GeometryReader { geo in
            let size = geo.size
            let (f0, f1) = layout.map(currentFractions) ?? (0.5, 0.5)
            let frames: (panes: [CGRect], dividers: [PaneLayout.Divider]) = layout?.frames(in: size, f0, f1) ?? ([CGRect(origin: .zero, size: size)], [])
            ZStack(alignment: .topLeading) {
                ForEach(Array(panes.enumerated()), id: \.element.id) { i, pane in
                    let r = inset(i < frames.panes.count ? frames.panes[i] : .zero, in: size)
                    pane.view
                        .frame(width: max(r.width, 0), height: max(r.height, 0))
                        .clipped()
                        .offset(x: r.minX, y: r.minY)
                }
                if let layout {
                    ForEach(frames.dividers) { d in divider(d, layout: layout) }
                }
            }
            .frame(width: size.width, height: size.height, alignment: .topLeading)
            .coordinateSpace(.named(Self.space))
        }
    }

    private static let space = "paneArea"
    /// The gap between panes that holds a divider: wide enough to grab easily, and with no pane under it
    /// (a PDF or text view underneath would keep switching the pointer back).
    static let gutter: CGFloat = 8

    /// A pane's frame minus half the gutter on every side that touches another pane.
    private func inset(_ r: CGRect, in size: CGSize) -> CGRect {
        guard panes.count > 1, r.width > 0 else { return r }
        let g = Self.gutter / 2
        var out = r
        if r.minX > 0.5 { out.origin.x += g; out.size.width -= g }
        if r.maxX < size.width - 0.5 { out.size.width -= g }
        if r.minY > 0.5 { out.origin.y += g; out.size.height -= g }
        if r.maxY < size.height - 0.5 { out.size.height -= g }
        return out
    }

    private func currentFractions(_ l: PaneLayout) -> (Double, Double) {
        if let f = fractions[l.rawValue] { return f }
        if let s = UserDefaults.standard.string(forKey: "paneFractions.\(l.rawValue)") {
            let parts = s.split(separator: ",").compactMap { Double($0) }
            if parts.count == 2 { return l.clamp(parts[0], parts[1]) }
        }
        return l.defaults
    }

    private func setFractions(_ f: (Double, Double), for l: PaneLayout, save: Bool) {
        fractions[l.rawValue] = f
        if save { UserDefaults.standard.set("\(f.0),\(f.1)", forKey: "paneFractions.\(l.rawValue)") }
    }

    private func divider(_ d: PaneLayout.Divider, layout: PaneLayout) -> some View {
        DividerHandle(vertical: d.vertical,
                      length: d.vertical ? d.line.height : d.line.width,
                      onDrag: { moved in
                          // Measured in the pane area (not on the moving divider), so dragging is steady.
                          let start = dragStart ?? currentFractions(layout)
                          if dragStart == nil { dragStart = start }
                          let f = Double(moved / max(d.span, 1))
                          let new = d.id == 0 ? layout.clamp(start.0 + f, start.1) : layout.clamp(start.0, start.1 + f)
                          setFractions(new, for: layout, save: false)
                      },
                      onEnd: {
                          dragStart = nil
                          setFractions(currentFractions(layout), for: layout, save: true)
                      },
                      onReset: { setFractions(layout.defaults, for: layout, save: true) },
                      space: Self.space)
            .offset(x: d.vertical ? d.line.minX - Self.gutter / 2 : d.line.minX,
                    y: d.vertical ? d.line.minY : d.line.minY - Self.gutter / 2)
    }
}

/// The divider in the gutter between two panes: a hairline with a small grip in the middle, highlighted
/// while the pointer is on it. The resize pointer is held for the whole drag, even if the pointer gets ahead.
private struct DividerHandle: View {
    let vertical: Bool
    let length: CGFloat
    let onDrag: (CGFloat) -> Void
    let onEnd: () -> Void
    let onReset: () -> Void
    let space: String
    @State private var hovering = false
    @State private var dragging = false

    #if os(macOS)
    private var cursor: NSCursor { vertical ? .resizeLeftRight : .resizeUpDown }
    #endif

    var body: some View {
        let active = hovering || dragging
        ZStack {
            #if os(macOS)
            Color(nsColor: .windowBackgroundColor)
            #else
            Color(uiColor: .systemBackground)
            #endif
            Rectangle()
                .fill(active ? Color.accentColor.opacity(0.6) : Palette.divider)
                .frame(width: vertical ? (active ? 2 : 1) : nil, height: vertical ? nil : (active ? 2 : 1))
            Capsule()
                .fill(active ? Color.accentColor : Color.secondary.opacity(0.45))
                .frame(width: vertical ? 4 : 28, height: vertical ? 28 : 4)
        }
        .frame(width: vertical ? PaneArea.gutter : length, height: vertical ? length : PaneArea.gutter)
        .contentShape(Rectangle())
        .onHover { inside in
            hovering = inside
            guard !dragging else { return }   // the drag holds the pointer; it's put back when the drag ends
            #if os(macOS)
            if inside { cursor.push() } else { NSCursor.pop() }
            #endif
        }
        .gesture(DragGesture(minimumDistance: 1, coordinateSpace: .named(space))
            .onChanged { v in
                if !dragging { dragging = true }
                #if os(macOS)
                cursor.set()
                #endif
                onDrag(vertical ? v.location.x - v.startLocation.x : v.location.y - v.startLocation.y)
            }
            .onEnded { _ in
                dragging = false
                onEnd()
                #if os(macOS)
                if !hovering { NSCursor.pop() }   // pushed on hover; left during the drag
                #endif
            })
        .onTapGesture(count: 2) { onReset() }
        .help("Drag to resize. Double-click to reset.")
    }
}

extension PaneLayout {
    /// Two panes start the way notes were last shown (right or bottom).
    static var defaultTwo: PaneLayout { UserDefaults.standard.string(forKey: "notesLayout") == "bottom" ? .stacked : .sideBySide }
}

/// Toolbar menu: pick the layout for the panes now open, or rotate which pane goes where.
struct PaneLayoutMenu: View {
    let paneCount: Int
    let rotate: () -> Void
    @AppStorage(PaneLayout.key2) private var layout2 = PaneLayout.defaultTwo
    @AppStorage(PaneLayout.key3) private var layout3 = PaneLayout.leftFull

    var body: some View {
        Menu {
            if paneCount == 2 {
                Picker("Two panes", selection: $layout2) {
                    ForEach(PaneLayout.two) { l in Label { Text(l.title) } icon: { Image(platformImage: l.icon) }.tag(l) }
                }
                .pickerStyle(.inline)
            } else if paneCount == 3 {
                Picker("Three panes", selection: $layout3) {
                    ForEach(PaneLayout.three) { l in Label { Text(l.title) } icon: { Image(platformImage: l.icon) }.tag(l) }
                }
                .pickerStyle(.inline)
            }
            Divider()
            Button("Rotate Panes") { rotate() }
        } label: {
            Label { Text("Layout") } icon: { Image(platformImage: (paneCount == 3 ? layout3 : layout2).icon) }
                .labelStyle(.iconOnly)
        }
        .help("Arrange the panes: side by side, stacked, or one of the three-pane layouts. Rotate moves each pane to the next place. Drag a divider to resize; double-click it to reset.")
    }
}
