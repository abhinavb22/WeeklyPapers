#if os(macOS)
import AppKit
#else
import UIKit
#endif

/// "Email…": opens a new draft in the default mail app (macOS's own Compose Email share service).
/// Subject = the paper's title; body = journal, date and DOI link. The PDF is attached only for
/// open-access papers (their Creative Commons licence allows sharing); for everything else the draft
/// carries the link, as publishers' terms ask (Nature: "email a link to the Site"). Nothing is sent:
/// you add the recipient and send it yourself.
enum EmailPaper {
    #if os(macOS)
    static var isAvailable: Bool { NSSharingService(named: .composeEmail) != nil }
    #else
    static var isAvailable: Bool { true }   // iPad: the share sheet (Mail is one of its choices)
    #endif

    @MainActor private static func body(_ p: Paper) -> String {
        var lines = [p.title, ""]
        let source = [p.displayJournal, Library.shortDate(p.date) ?? p.date].filter { !$0.isEmpty }.joined(separator: " · ")
        if !source.isEmpty { lines.append(source) }
        lines.append("https://doi.org/\(p.doi)")
        return lines.joined(separator: "\n")
    }

    @MainActor
    static func compose(_ p: Paper, file: URL?, openAccess: Bool) {
        let file = openAccess ? file : nil
        #if os(iOS)
        var items: [Any] = [body(p)]
        if let file { items.append(file) }
        guard let top = Platform.topViewController() else { return }
        let vc = UIActivityViewController(activityItems: items, applicationActivities: nil)
        vc.setValue(p.title, forKey: "subject")
        vc.popoverPresentationController?.sourceView = top.view
        vc.popoverPresentationController?.sourceRect = CGRect(x: top.view.bounds.midX, y: top.view.bounds.midY, width: 1, height: 1)
        vc.popoverPresentationController?.permittedArrowDirections = []
        top.present(vc, animated: true)
        #else
        guard let service = NSSharingService(named: .composeEmail) else { return }
        service.subject = p.title
        let lines = [body(p)]
        var items: [Any] = [body(p)]
        if let file { items.append(file) }
        if service.canPerform(withItems: items) {
            service.perform(withItems: items)
        } else {
            service.perform(withItems: lines)   // mail app that can't take attachments
        }
        #endif
    }
}
