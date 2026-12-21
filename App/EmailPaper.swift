#if os(macOS)
import AppKit
#else
import UIKit
#endif

/// What an "Email…" draft says, from the subject and body set in Settings ▸ Email. Fields in braces
/// are filled in from the paper; a field the paper doesn't have is left out, along with a " · " next to it.
enum EmailTemplate {
    static let defaultSubject = "{title}"
    static let defaultBody = "{title}\n\n{journal} · {date}\n{link}"

    struct Field: Identifiable {
        let token: String, label: String
        var id: String { token }
    }
    static let fields = [
        Field(token: "{title}", label: "Title"),
        Field(token: "{authors}", label: "Authors"),
        Field(token: "{first author}", label: "First author"),
        Field(token: "{journal}", label: "Journal"),
        Field(token: "{date}", label: "Date"),
        Field(token: "{link}", label: "Link"),
        Field(token: "{doi}", label: "DOI"),
        Field(token: "{abstract}", label: "Abstract"),
    ]

    /// The paper's value for each field.
    @MainActor static func values(_ p: Paper, abstract: String) -> [String: String] {
        let authors = p.authors.count > 20 ? p.authors.prefix(20).joined(separator: ", ") + " et al." : p.authors.joined(separator: ", ")
        let link = p.doi.isEmpty ? p.articleURL.absoluteString : "https://doi.org/\(p.doi)"
        return [
            "{title}": p.title,
            "{authors}": authors,
            "{first author}": p.authors.first ?? "",
            "{journal}": p.displayJournal,
            "{date}": Library.shortDate(p.date) ?? p.date,
            "{link}": link,
            "{doi}": p.doi,
            "{abstract}": abstract,
        ]
    }

    @MainActor static func fill(_ template: String, _ p: Paper, abstract: String) -> String {
        var text = template
        for (token, value) in values(p, abstract: abstract) {
            text = text.replacingOccurrences(of: token, with: value, options: .caseInsensitive)
        }
        // Drop the " · " left around an empty field, then any run of blank lines.
        let lines = text.components(separatedBy: "\n").map { line -> String in
            guard line.contains("·") else { return line }
            return line.components(separatedBy: "·").map { $0.trimmingCharacters(in: .whitespaces) }
                .filter { !$0.isEmpty }.joined(separator: " · ")
        }
        return lines.joined(separator: "\n")
            .replacingOccurrences(of: #"\n{3,}"#, with: "\n\n", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    @MainActor static func subject(_ p: Paper, library: Library) -> String {
        fill(library.settings.emailSubject, p, abstract: library.abstract(p))
            .replacingOccurrences(of: "\n", with: " ")
    }

    @MainActor static func body(_ p: Paper, library: Library) -> String {
        fill(library.settings.emailBody, p, abstract: library.abstract(p))
    }
}

/// "Email…": opens a new draft in the default mail app (macOS's own Compose Email share service).
/// Subject and body come from Settings ▸ Email (EmailTemplate). The PDF is attached only for
/// open-access papers (their Creative Commons licence allows sharing); for everything else the draft
/// carries the link, as publishers' terms ask (Nature: "email a link to the Site"). Nothing is sent:
/// you add the recipient and send it yourself.
enum EmailPaper {
    #if os(macOS)
    static var isAvailable: Bool { NSSharingService(named: .composeEmail) != nil }
    #else
    static var isAvailable: Bool { true }   // iPad: the share sheet (Mail is one of its choices)
    #endif

    @MainActor
    static func compose(_ p: Paper, library: Library) {
        let file = library.isOpenAccess(p) ? library.readableFile(for: p) : nil
        let subject = EmailTemplate.subject(p, library: library)
        let body = EmailTemplate.body(p, library: library)
        #if os(iOS)
        var items: [Any] = [body]
        if let file { items.append(file) }
        guard let top = Platform.topViewController() else { return }
        let vc = UIActivityViewController(activityItems: items, applicationActivities: nil)
        vc.setValue(subject, forKey: "subject")
        vc.popoverPresentationController?.sourceView = top.view
        vc.popoverPresentationController?.sourceRect = CGRect(x: top.view.bounds.midX, y: top.view.bounds.midY, width: 1, height: 1)
        vc.popoverPresentationController?.permittedArrowDirections = []
        top.present(vc, animated: true)
        #else
        guard let service = NSSharingService(named: .composeEmail) else { return }
        service.subject = subject
        var items: [Any] = [body]
        if let file { items.append(file) }
        if service.canPerform(withItems: items) {
            service.perform(withItems: items)
        } else {
            service.perform(withItems: [body])   // mail app that can't take attachments
        }
        #endif
    }
}
