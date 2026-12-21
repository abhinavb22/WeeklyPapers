import SwiftUI
import UniformTypeIdentifiers

/// "Add manually": a PDF plus the details you type, for reports, theses and other papers that aren't in
/// PubMed, bioRxiv, medRxiv or arXiv. Opened from Imports (empty, or pre-filled from a PDF that couldn't be identified).
struct ManualPaperSheet: View {
    @Environment(Library.self) private var library
    @Environment(\.openWindow) private var openWindow
    @Environment(\.openPaper) private var openPaper
    var initialPDF: URL? = nil
    var initialName: String? = nil
    var onAdded: () -> Void = {}
    let onClose: () -> Void

    @State private var draft = ManualPaperDraft()
    @State private var dropTargeted = false
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            VStack(alignment: .leading, spacing: 4) {
                Text("Add a paper manually").font(.title3.weight(.semibold))
                Text("For technical reports, theses and anything else that isn't in PubMed, bioRxiv, medRxiv or arXiv. Only the title is required.")
                    .font(.callout).foregroundStyle(.secondary)
            }
            .padding([.horizontal, .top], 20).padding(.bottom, 12)

            pdfBox.padding(.horizontal, 20)

            Form {
                TextField("Title", text: $draft.title, prompt: Text("Required"), axis: .vertical)
                    .lineLimit(1...3)
                TextField("Authors", text: $draft.authors, prompt: Text("One per line, or separated by ;  e.g. Ada Lovelace; Smith J"), axis: .vertical)
                    .lineLimit(1...4)
                HStack {
                    TextField("Date", text: $draft.date, prompt: Text("2024 or 2024-03-15"))
                    if !draft.date.isEmpty && draft.normalisedDate == nil {
                        Text("Use 2024, 2024-03 or 2024-03-15").font(.caption).foregroundStyle(.red)
                    }
                }
                Picker("Type", selection: $draft.type) {
                    ForEach(ManualPaperDraft.types, id: \.self) { Text($0).tag($0) }
                }
                TextField("Source", text: $draft.source, prompt: Text("Institution or series, e.g. NASA Technical Report"))
                TextField("Link", text: $draft.link, prompt: Text("Optional web page"))
                TextField("DOI", text: $draft.doi, prompt: Text("Optional"))
                TextField("Abstract", text: $draft.abstract, prompt: Text("Optional"), axis: .vertical)
                    .lineLimit(2...6)
            }
            .formStyle(.grouped)
            .scrollContentBackground(.hidden)

            if let error {
                Text(error).font(.callout).foregroundStyle(.red).padding(.horizontal, 20)
            }
            HStack {
                Spacer()
                Button("Cancel", role: .cancel, action: onClose).keyboardShortcut(.cancelAction)
                Button { add() } label: {
                    if busy { ProgressView().controlSize(.small) } else { Text(draft.pdf == nil ? "Add to Collections" : "Add and Save PDF") }
                }
                .buttonStyle(.borderedProminent)
                .keyboardShortcut(.defaultAction)
                .disabled(!draft.isValid || busy)
            }
            .padding(20)
        }
        .frame(width: 560)
        .onAppear {
            if let initialPDF, draft.pdf == nil { setPDF(initialPDF, staged: true); pdfName = initialName }
        }
    }

    // MARK: PDF

    private var pdfBox: some View {
        HStack(spacing: 10) {
            Image(systemName: draft.pdf == nil ? "doc.badge.plus" : "doc.fill")
                .font(.title2)
                .foregroundStyle(draft.pdf == nil ? Color.secondary : Color.indigo)
            VStack(alignment: .leading, spacing: 2) {
                if let pdf = draft.pdf {
                    Text(pdfName ?? pdf.lastPathComponent).font(.callout.weight(.medium)).lineLimit(1)
                    Text("Saved into your Papers folder when added. Empty fields were filled from the PDF where possible.")
                        .font(.caption).foregroundStyle(.secondary)
                } else {
                    Text("Drop a PDF here, or choose one").font(.callout.weight(.medium))
                    Text("Optional. Without a PDF the paper is added with its link; add the PDF later from the reader.")
                        .font(.caption).foregroundStyle(.secondary)
                }
            }
            Spacer()
            if draft.pdf != nil {
                Button("Remove") { draft.pdf = nil; pdfName = nil }
            }
            Button(draft.pdf == nil ? "Choose PDF…" : "Change…") { choosePDF() }
        }
        .padding(12)
        .background(RoundedRectangle(cornerRadius: 10).fill(dropTargeted ? Color.accentColor.opacity(0.1) : Color.secondary.opacity(0.06)))
        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(dropTargeted ? Color.accentColor : Color.secondary.opacity(0.25),
                                                                  style: StrokeStyle(lineWidth: 1.5, dash: [6, 4])))
        .dropDestination(for: URL.self) { urls, _ in
            guard let pdf = urls.first(where: { $0.pathExtension.lowercased() == "pdf" }) else { return false }
            setPDF(pdf, staged: false)
            return true
        } isTargeted: { dropTargeted = $0 }
    }

    @State private var pdfName: String?

    private func choosePDF() {
        Task {
            if let url = await Platform.pickFiles(types: [.pdf], message: "Choose the PDF of this paper").first { setPDF(url, staged: false) }
        }
    }

    private func setPDF(_ url: URL, staged: Bool) {
        guard let copy = staged ? url : library.stageForManualAdd(url) else {
            error = "Couldn't read “\(url.lastPathComponent)”."
            return
        }
        error = nil
        draft.pdf = copy
        pdfName = staged ? nil : url.lastPathComponent
        draft.prefill(from: copy)
    }

    // MARK: Add

    private func add() {
        busy = true
        error = nil
        Task {
            defer { busy = false }
            do {
                let (paper, existed) = try await library.addManualPaper(draft)
                onAdded()
                onClose()
                if existed { library.importNote = "“\(paper.title)” was already in Collections (same DOI)." }
            } catch {
                self.error = "Couldn't add it: \(error.localizedDescription)"
            }
        }
    }
}
