import AppKit

/// "Email…": opens a new draft in the default mail app (macOS's own Compose Email share service).
/// Subject = the paper's title; body = journal, date and DOI link. The PDF is attached only for
/// open-access papers (their Creative Commons licence allows sharing); for everything else the draft
/// carries the link, as publishers' terms ask (Nature: "email a link to the Site"). Nothing is sent:
/// you add the recipient and send it yourself.
enum EmailPaper {
    static var isAvailable: Bool { NSSharingService(named: .composeEmail) != nil }

    @MainActor
    static func compose(_ p: Paper, file: URL?, openAccess: Bool) {
        let file = openAccess ? file : nil
        guard let service = NSSharingService(named: .composeEmail) else { return }
        service.subject = p.title
        var lines = [p.title, ""]
        let source = [p.displayJournal, Library.shortDate(p.date) ?? p.date].filter { !$0.isEmpty }.joined(separator: " · ")
        if !source.isEmpty { lines.append(source) }
        lines.append("https://doi.org/\(p.doi)")
        var items: [Any] = [lines.joined(separator: "\n")]
        if let file { items.append(file) }
        if service.canPerform(withItems: items) {
            service.perform(withItems: items)
        } else {
            service.perform(withItems: [lines.joined(separator: "\n")])   // mail app that can't take attachments
        }
    }
}
