import Foundation
#if os(macOS)
import AppKit
#else
import UIKit
#endif

/// Notes on papers: one Markdown file per paper in Notes/ (next to Papers/ and Collections/), named like the
/// paper's PDF ("LastName_year_journal_title.md"). Plain .md with YAML properties at the top, so the
/// folder works as (part of) an Obsidian vault.
extension Library {
    var notesFolder: URL { downloadFolder.appendingPathComponent("Notes", isDirectory: true) }

    func noteFile(for p: Paper) -> URL {
        let base = (p.suggestedFileName as NSString).deletingPathExtension
        return notesFolder.appendingPathComponent(base).appendingPathExtension("md")
    }

    func hasNote(_ p: Paper) -> Bool { FileManager.default.fileExists(atPath: noteFile(for: p).path) }

    /// The note's text, or nil if there's no note yet.
    func readNote(for p: Paper) -> String? {
        Coordinated.read(noteFile(for: p)).flatMap { String(data: $0, encoding: .utf8) }
    }

    func writeNote(_ text: String, for p: Paper) throws {
        try FileManager.default.createDirectory(at: notesFolder, withIntermediateDirectories: true)
        try Coordinated.write(Data(text.utf8), to: noteFile(for: p))
        NoteSummaries.shared.update(noteFile(for: p), text: text)
    }

    /// The "My summary" section of the paper's note (a few lines you wrote), if there is one.
    func noteSummary(for p: Paper) -> String? { NoteSummaries.shared.summary(in: noteFile(for: p)) }

    /// What a new note starts with: the paper's details as Obsidian properties, then a heading.
    func noteTemplate(for p: Paper) -> String {
        func q(_ s: String) -> String { "\"" + s.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"") + "\"" }
        var lines = ["---", "title: \(q(p.title))"]
        if !p.authors.isEmpty {
            lines.append("authors:")
            lines += p.authors.prefix(30).map { "  - \(q($0))" }
        }
        lines.append("journal: \(q(p.displayJournal))")
        if !p.date.isEmpty { lines.append("date: \(p.date)") }
        if !p.doi.isEmpty { lines.append("doi: \(q(p.doi))") }
        if let pmid = p.pmid ?? collectedVersion(of: p)?.pmid { lines.append("pmid: \(q(pmid))") }
        lines.append("url: \(q(p.articleURL.absoluteString))")
        lines.append("pdf: \(q("[[Papers/\(p.suggestedFileName)]]"))")
        lines.append("tags:")
        lines.append("  - paper")
        lines.append("---")
        lines.append("")
        lines.append("# \(p.title)")
        lines.append("")
        lines.append(NoteSummaries.heading)
        lines.append("")
        lines.append("")
        lines.append("## Notes")
        lines.append("")
        lines.append("")
        return lines.joined(separator: "\n")
    }

    /// Obsidian, if it's installed.
    static var obsidianApp: URL? {
        #if os(macOS)
        NSWorkspace.shared.urlForApplication(toOpen: URL(string: "obsidian://open")!)
        #else
        nil   // on iPad, the button stays hidden (Obsidian can open the folder on its own)
        #endif
    }

    /// Opens the note in Obsidian (works when the Notes folder is inside an Obsidian vault).
    func openNoteInObsidian(_ p: Paper) {
        var c = URLComponents()
        c.scheme = "obsidian"
        c.host = "open"
        c.queryItems = [URLQueryItem(name: "path", value: noteFile(for: p).path)]
        if let url = c.url { Platform.open(url) }
    }
}


/// Keeps editors of the same note in step: each one announces its saves, and the others take the
/// new text (when they have no unsaved typing). Edits made outside the app (Obsidian) are picked
/// up when the app comes back to the front.
enum NoteSync {
    static let didSave = Notification.Name("WeeklyPapersNoteDidSave")

    struct Saved {
        let url: URL, text: String, sender: UUID
        init?(_ n: Notification) {
            guard let url = n.userInfo?["url"] as? URL, let text = n.userInfo?["text"] as? String,
                  let sender = n.userInfo?["sender"] as? UUID else { return nil }
            self.url = url; self.text = text; self.sender = sender
        }
    }

    static func post(url: URL, text: String, sender: UUID) {
        NotificationCenter.default.post(name: didSave, object: nil, userInfo: ["url": url, "text": text, "sender": sender])
    }
}

/// The "## My summary" section of each note, read once and kept until the note changes (saved here, or
/// edited in Obsidian: cleared when the app becomes active). Shown in Collections and My reading list.
@Observable @MainActor
final class NoteSummaries {
    static let shared = NoteSummaries()
    static let heading = "## My summary"

    private(set) var version = 0
    @ObservationIgnored private var cache: [String: String?] = [:]

    func summary(in url: URL) -> String? {
        _ = version   // views redraw when a summary changes
        if let cached = cache[url.path] { return cached }
        let found = (try? String(contentsOf: url, encoding: .utf8)).flatMap(Self.parse)
        cache[url.path] = .some(found)
        return found
    }

    func update(_ url: URL, text: String) {
        let new = Self.parse(text)
        if cache[url.path] != .some(new) { cache[url.path] = .some(new); version += 1 }
    }

    func invalidate() { cache.removeAll(); version += 1 }

    /// The lines under a "Summary" / "My summary" heading (any level), up to the next heading.
    nonisolated static func parse(_ text: String) -> String? {
        var lines = text.components(separatedBy: "\n")
        // Skip the YAML properties.
        if lines.first?.trimmingCharacters(in: .whitespaces) == "---",
           let end = lines.dropFirst().firstIndex(where: { $0.trimmingCharacters(in: .whitespaces) == "---" }) {
            lines = Array(lines[(end + 1)...])
        }
        let isHeading = { (l: String) in l.range(of: #"^\s*#{1,6}\s"#, options: .regularExpression) != nil }
        guard let start = lines.firstIndex(where: {
            $0.range(of: #"^\s*#{1,6}\s*(my\s+)?summary\s*:?\s*$"#, options: [.regularExpression, .caseInsensitive]) != nil
        }) else { return nil }
        var body: [String] = []
        for line in lines[(start + 1)...] {
            if isHeading(line) { break }
            body.append(line)
        }
        let text = body.joined(separator: "\n")
            .replacingOccurrences(of: #"<!--[\s\S]*?-->"#, with: "", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return text.isEmpty ? nil : text
    }
}
