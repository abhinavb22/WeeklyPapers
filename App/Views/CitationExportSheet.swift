import SwiftUI

#if os(macOS)
#if os(macOS)
import AppKit
#else
import UIKit
#endif
import UniformTypeIdentifiers

/// Collections → Export Citations: choose papers (those shown with the current filters, or all of
/// Collections; untick any), a format (RIS, BibTeX, CSL-JSON, or a reference list in Nature, Cell,
/// Science, APA or NLM style), then Save or Copy.
struct CitationExportSheet: View {
    @Environment(Library.self) private var library
    let shown: [Paper]
    let all: [Paper]
    let onClose: () -> Void

    private enum Scope: String { case shown, all }
    @State private var scope = Scope.shown
    @State private var chosen: Set<String> = []
    @AppStorage("citationFormat") private var format = CitationFormat.ris
    @State private var busy = false
    @State private var message: String?

    private var papers: [Paper] { scope == .shown ? shown : all }
    private var selected: [Paper] { papers.filter { chosen.contains($0.id) } }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Export citations").font(.title3.weight(.semibold))

            Picker("", selection: $scope) {
                Text("Shown now (\(shown.count))").tag(Scope.shown)
                Text("All of Collections (\(all.count))").tag(Scope.all)
            }
            .pickerStyle(.segmented)
            .labelsHidden()
            .onChange(of: scope) { _, _ in chosen = Set(papers.map(\.id)) }

            HStack {
                Text("\(selected.count) of \(papers.count) selected").font(.callout).foregroundStyle(.secondary)
                Spacer()
                Button("Select All") { chosen = Set(papers.map(\.id)) }.linkButton()
                Button("Select None") { chosen = [] }.linkButton()
            }

            List(papers) { p in
                Toggle(isOn: Binding(get: { chosen.contains(p.id) }, set: { on in
                    if on { chosen.insert(p.id) } else { chosen.remove(p.id) }
                })) {
                    VStack(alignment: .leading, spacing: 1) {
                        Text(p.title).lineLimit(1)
                        Text("\(p.authors.first.map { $0 + (p.authors.count > 1 ? " et al." : "") } ?? "") · \(p.displayJournal) · \(String(p.date.prefix(4)))")
                            .font(.caption).foregroundStyle(.secondary).lineLimit(1)
                    }
                }
                .checkboxToggle()
            }
            .listStyle(.bordered(alternatesRowBackgrounds: true))
            .frame(minHeight: 220)

            Picker("Format", selection: $format) {
                Section("For reference managers") {
                    ForEach([CitationFormat.ris, .bibtex, .csl]) { Text($0.title).tag($0) }
                }
                Section("Reference list") {
                    ForEach([CitationFormat.nature, .hhmi, .cell, .science, .apa, .nlm]) { Text($0.title).tag($0) }
                }
            }
            Text(format.isStyle
                 ? "Saved as rich text (.rtf) with italic journal names; Copy puts it on the clipboard for Word or Pages."
                 : "Open the saved file with your reference manager (or File → Import in it) to add these papers.")
                .font(.caption).foregroundStyle(.secondary)

            if let message {
                Text(message).font(.callout).foregroundStyle(.secondary)
            }
            HStack {
                if busy { ProgressView().controlSize(.small); Text("Getting citation details…").font(.caption).foregroundStyle(.secondary) }
                Spacer()
                Button("Close", role: .cancel, action: onClose).keyboardShortcut(.cancelAction)
                Button("Copy") { Task { await copy() } }
                    .disabled(selected.isEmpty || busy)
                Button("Save…") { Task { await save() } }
                    .buttonStyle(.borderedProminent)
                    .keyboardShortcut(.defaultAction)
                    .disabled(selected.isEmpty || busy)
            }
        }
        .padding(20)
        .frame(width: 600, height: 620)
        .onAppear { chosen = Set(papers.map(\.id)) }
    }

    /// Citations for the chosen papers, in list order (looking up any not stored yet).
    private func records() async -> [CitationRecord] {
        busy = true
        defer { busy = false }
        await library.syncCitations(only: selected)
        return selected.map { library.citation(for: $0) }
    }

    private func copy() async {
        let recs = await records()
        let pb = NSPasteboard.general
        pb.clearContents()
        if format.isStyle {
            let attr = format.formatted(recs)
            if let rtf = try? attr.data(from: NSRange(location: 0, length: attr.length), documentAttributes: [.documentType: NSAttributedString.DocumentType.rtf]) {
                pb.setData(rtf, forType: .rtf)
            }
            pb.setString(attr.string, forType: .string)
        } else {
            pb.setString(format.text(recs), forType: .string)
        }
        message = "Copied \(recs.count) citation\(recs.count == 1 ? "" : "s")."
    }

    private func save() async {
        let recs = await records()
        let panel = NSSavePanel()
        panel.nameFieldStringValue = (recs.count == 1 ? "citation" : "citations") + "." + format.fileExtension
        panel.allowedContentTypes = [UTType(filenameExtension: format.fileExtension) ?? .data]
        panel.directoryURL = library.downloadFolder.appendingPathComponent("Citations")
        guard panel.runModal() == .OK, let url = panel.url else { return }
        do {
            if format.isStyle {
                let attr = format.formatted(recs)
                let data = try attr.data(from: NSRange(location: 0, length: attr.length), documentAttributes: [.documentType: NSAttributedString.DocumentType.rtf])
                try data.write(to: url, options: .atomic)
            } else {
                try format.text(recs).write(to: url, atomically: true, encoding: .utf8)
            }
            message = "Saved \(recs.count) citation\(recs.count == 1 ? "" : "s") to “\(url.lastPathComponent)”."
        } catch {
            message = "Couldn't save: \(error.localizedDescription)"
        }
    }
}
#endif
