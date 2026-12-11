import SwiftUI

#if os(iOS)
import UIKit
import PencilKit

/// What the handwriting sheet is editing: a new drawing, or an existing one (its picture's file name).
struct HandwritingTarget: Identifiable {
    var existing: String?
    var id: String { existing ?? "new" }
}

/// A page to write or draw on with the Pencil, for a note. Done saves two files in Notes/attachments/:
/// "Handwriting <date>.png" (what the note shows, also on the Mac and in Obsidian) and the matching
/// ".drawing" (the strokes, so it can be edited again here). Editing keeps the same names.
struct HandwritingSheet: View {
    let notesFolder: URL
    let target: HandwritingTarget
    /// Called with the picture's file name after saving (new drawings get inserted into the note).
    let onSave: (String) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var drawing: PKDrawing
    @State private var canvasWidth: CGFloat = 700
    @State private var error: String?

    init(notesFolder: URL, target: HandwritingTarget, onSave: @escaping (String) -> Void) {
        self.notesFolder = notesFolder
        self.target = target
        self.onSave = onSave
        // Loaded here rather than on appear, so the canvas starts out with the strokes.
        var d = PKDrawing()
        if let name = target.existing {
            let file = Handwriting.drawingFile(forPicture: NotesAttachments.folder(notesFolder).appendingPathComponent(name))
            if let data = try? Data(contentsOf: file), let saved = try? PKDrawing(data: data) { d = saved }
        }
        _drawing = State(initialValue: d)
    }

    var body: some View {
        NavigationStack {
            HandwritingCanvas(drawing: $drawing, width: $canvasWidth)
                .background(Color.white)
                .ignoresSafeArea(edges: .bottom)
                .navigationTitle(target.existing == nil ? "Handwriting" : "Edit Handwriting")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Done") { save() }.disabled(drawing.strokes.isEmpty && target.existing == nil)
                    }
                }
                .alert("Couldn't save the handwriting", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) {
                    Button("OK") { error = nil }
                } message: { Text(error ?? "") }
        }
    }

    private var folder: URL { NotesAttachments.folder(notesFolder) }

    private func save() {
        // The picture: the width of the page, down to just below the last stroke, ink on white.
        let height = max(drawing.bounds.maxY + 24, 80)
        let rect = CGRect(x: 0, y: 0, width: canvasWidth, height: height)
        var ink = UIImage()
        UITraitCollection(userInterfaceStyle: .light).performAsCurrent {
            ink = drawing.image(from: rect, scale: 2)
        }
        let format = UIGraphicsImageRendererFormat()
        format.scale = 2
        let picture = UIGraphicsImageRenderer(size: rect.size, format: format).image { ctx in
            UIColor.white.setFill()
            ctx.fill(CGRect(origin: .zero, size: rect.size))
            ink.draw(in: CGRect(origin: .zero, size: rect.size))
        }
        guard let png = picture.pngData() else { error = "The picture couldn't be made."; return }

        let name: String
        if let existing = target.existing {
            name = existing
            do { try png.write(to: folder.appendingPathComponent(existing), options: .atomic) }
            catch { self.error = error.localizedDescription; return }
        } else {
            guard let saved = NotesAttachments.savePNG(png, prefix: Handwriting.prefix.trimmingCharacters(in: .whitespaces), notesFolder: notesFolder) else {
                error = "Couldn't write to Notes/attachments."
                return
            }
            name = saved
        }
        try? drawing.dataRepresentation().write(to: Handwriting.drawingFile(forPicture: folder.appendingPathComponent(name)), options: .atomic)
        onSave(name)
        dismiss()
    }
}

/// Tells the coordinator when it's laid out, so the page gets its height once it has a size.
private final class GrowingCanvas: PKCanvasView {
    var onLayout: ((PKCanvasView) -> Void)?
    private var lastSize: CGSize = .zero
    override func layoutSubviews() {
        super.layoutSubviews()
        onLayout?(self)
        // Strokes set before the canvas has its size (or while the sheet animates in) aren't always
        // drawn; set them again whenever the size settles.
        if bounds.size != lastSize, bounds.width > 1, window != nil {
            lastSize = bounds.size
            guard !drawing.strokes.isEmpty else { return }
            for delay in [0.05, 0.5] {
                DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
                    guard let self else { return }
                    // Assigning the same drawing is ignored, so clear it and put it back (quietly).
                    let d = self.drawing, delegate = self.delegate
                    self.delegate = nil
                    self.drawing = PKDrawing()
                    self.drawing = d
                    self.delegate = delegate
                }
            }
        }
    }
}

/// PKCanvasView with Apple's tool picker; a tall page that scrolls, growing as you write.
private struct HandwritingCanvas: UIViewRepresentable {
    @Binding var drawing: PKDrawing
    @Binding var width: CGFloat

    func makeUIView(context: Context) -> PKCanvasView {
        let canvas = GrowingCanvas()
        canvas.onLayout = { [weak coordinator = context.coordinator] c in coordinator?.grow(c) }
        canvas.backgroundColor = .white
        canvas.overrideUserInterfaceStyle = .light   // black ink stays black
        canvas.drawingPolicy = UserDefaults.standard.bool(forKey: PDFInk.fingerKey) ? .anyInput : .pencilOnly
        canvas.alwaysBounceVertical = true
        canvas.drawing = drawing
        canvas.delegate = context.coordinator
        canvas.tool = PKInkingTool(.pen, color: .black, width: 3)
        context.coordinator.toolPicker.addObserver(canvas)
        context.coordinator.toolPicker.setVisible(true, forFirstResponder: canvas)
        DispatchQueue.main.async { canvas.becomeFirstResponder() }
        return canvas
    }

    func updateUIView(_ canvas: PKCanvasView, context: Context) {
        context.coordinator.grow(canvas)
    }

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    final class Coordinator: NSObject, PKCanvasViewDelegate {
        let parent: HandwritingCanvas
        let toolPicker = PKToolPicker()
        init(_ parent: HandwritingCanvas) { self.parent = parent }

        func canvasViewDrawingDidChange(_ canvasView: PKCanvasView) {
            parent.drawing = canvasView.drawing
            grow(canvasView)
        }

        /// Room below the last stroke to keep writing.
        func grow(_ canvas: PKCanvasView) {
            let w = canvas.bounds.width
            guard w > 1, canvas.bounds.height > 1 else { return }   // not laid out yet
            if abs(parent.width - w) > 1 { DispatchQueue.main.async { self.parent.width = w } }
            // An empty drawing's bounds are CGRect.null, whose maxY is infinite.
            let lastY = canvas.drawing.strokes.isEmpty ? 0 : canvas.drawing.bounds.maxY
            let needed = max(canvas.bounds.height * 1.5, lastY + canvas.bounds.height * 0.6)
            if abs(canvas.contentSize.height - needed) > 40 || canvas.contentSize.width != w {
                canvas.contentSize = CGSize(width: w, height: needed)
            }
        }
    }
}
#endif

#if os(iOS)
extension View {
    /// The handwriting sheet for a notes editor: "Handwriting" in its + menu sets `target` to a new
    /// drawing; tapping a handwriting picture in the note opens that one.
    func handwritingSheet(_ target: Binding<HandwritingTarget?>, notesFolder: URL, bridge: NotesEditorBridge,
                          insert: @escaping (String) -> Void) -> some View {
        sheet(item: target) { t in
            HandwritingSheet(notesFolder: notesFolder, target: t) { name in
                if t.existing == nil { insert("![[\(name)]]") } else { bridge.refresh?() }
            }
        }
        .onAppear { bridge.editHandwriting = { name in target.wrappedValue = HandwritingTarget(existing: name) } }
    }
}
#endif
