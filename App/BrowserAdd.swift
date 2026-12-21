#if os(macOS)
import AppKit
#else
import UIKit
#endif
import SwiftUI

/// Adding the paper you're looking at in your browser. A bookmarklet ("Add to Weekly Papers" in the
/// browser's favourites bar) reads the page's identifiers — the citation_doi tag journals put on article
/// pages for Google Scholar and Zotero, a PMID on PubMed, an arXiv id — and opens
/// weeklypapers://add?doi=…&pmid=…&arxiv=…&title=…&url=…. The app looks the paper up (PubMed, bioRxiv,
/// arXiv, then the DOI's own record) and adds it to Collections. Only metadata is fetched; never a PDF.
struct BrowserAdd: Identifiable {
    enum Status {
        case lookingUp
        case added(Paper, existed: Bool)
        case failed(String)
    }
    let id = UUID()
    let request: [String: String]
    var status: Status = .lookingUp

    var pageTitle: String? { request["title"] }
    var pageURL: URL? { request["url"].flatMap(URL.init(string:)) }
}

extension Library {
    /// Handles weeklypapers://add: shows the sheet straight away and looks the paper up.
    func handleBrowserAdd(_ fields: [String: String]) {
        let item = BrowserAdd(request: fields)
        browserAdd = item
        Task {
            let status = await resolveBrowserAdd(fields)
            if browserAdd?.id == item.id { browserAdd?.status = status }
        }
    }

    private func resolveBrowserAdd(_ fields: [String: String]) async -> BrowserAdd.Status {
        var dois = PubMedClient.dois(in: fields["doi"] ?? "")
        let pmid = fields["pmid"].flatMap { $0.allSatisfy(\.isNumber) ? $0 : nil }
        let pageURL = fields["url"].flatMap(URL.init(string:))
        // arXiv ids only from places that are surely arXiv (a loose match would catch numbers in other
        // DOIs, e.g. 10.1016/j.cell.2024.01234): the page's arXiv tag, an arXiv DOI, an arxiv.org address.
        var arxivText = fields["arxiv"] ?? ""
        if let doi = dois.first, doi.lowercased().hasPrefix("10.48550/arxiv.") { arxivText += " " + doi.dropFirst("10.48550/arxiv.".count) }
        if pageURL?.host()?.hasSuffix("arxiv.org") == true { arxivText += " " + pageURL!.path }
        let arxiv = ArXivClient.arxivIDs(in: arxivText)

        // Nothing from the page itself: what the address says (a DOI in it, a Nature article id), then
        // the page's own citation_doi tag fetched once (useful when the bookmark ran on a PDF).
        if dois.isEmpty, pmid == nil, arxiv.isEmpty, let pageURL {
            dois = Self.doisInAddress(pageURL)
            if dois.isEmpty, let fetched = await Self.citationDOI(of: pageURL) { dois = [fetched] }
        }

        let client = PubMedClient()
        var found: Paper?
        if let pmid {
            if let p = try? await client.record(pmid: pmid) { found = p }
            else { found = try? await client.details(pmids: [pmid]).first }
        }
        if found == nil, let doi = dois.first, !doi.lowercased().hasPrefix("10.48550/arxiv.") {
            if let p = try? await client.paper(forDOI: doi) { found = p }
            else if PubMedClient.isPreprintDOI(doi), let p = try? await client.preprint(forDOI: doi) { found = p }
        }
        if found == nil, !arxiv.isEmpty {
            found = try? await ArXivClient().search(title: "", author: "", journal: "", doi: arxiv.prefix(1).joined()).first
        }
        if let paper = found {
            if let existing = collectedVersion(of: paper) { return .added(existing, existed: true) }
            addToCollection(paper)
            refreshFromEuropePMC(paper)
            return .added(collectedVersion(of: paper) ?? paper, existed: false)
        }

        // Not in PubMed, bioRxiv, medRxiv or arXiv (conference paper, a journal PubMed doesn't cover…): the DOI's
        // own record from doi.org (Crossref or DataCite), added like a hand-entered paper.
        if let doi = dois.first, let record = await CitationStore.fetch(doi: doi), !record.title.isEmpty {
            var d = ManualPaperDraft()
            d.title = record.title
            d.authors = record.author.compactMap { n in
                n.literal ?? [n.given, n.family].compactMap { $0 }.joined(separator: " ")
            }.filter { !$0.isEmpty }.joined(separator: "; ")
            d.date = record.issued.prefix(3).enumerated().map { $0.offset == 0 ? String($0.element) : String(format: "%02d", $0.element) }.joined(separator: "-")
            d.source = record.containerTitle ?? record.publisher ?? ""
            d.type = record.type.contains("proceedings") || record.type == "paper-conference" ? "Conference paper"
                : record.type == "posted-content" ? "Preprint" : record.type.hasPrefix("article") ? "Article" : "Other"
            d.link = record.URL ?? pageURL?.absoluteString ?? ""
            d.doi = doi
            d.abstract = record.abstract.map(Self.stripTags) ?? ""
            if let result = try? await addManualPaper(d) { return .added(result.paper, existed: result.existed) }
        }

        if let doi = dois.first { return .failed("Couldn't find DOI \(doi) in PubMed, bioRxiv, medRxiv, arXiv or at doi.org.") }
        if pmid != nil { return .failed("Couldn't find PMID \(pmid!) in PubMed.") }
        return .failed("This page doesn't say which paper it is (no DOI, PMID or arXiv id). Open the paper's article page, not a search or PDF viewer, and try again.")
    }

    /// A paper read from PubMed directly lacks Europe PMC's open-access flag (and maybe the PMC id).
    /// Fetches them in the background (Europe PMC can be slow) and updates the collected copy.
    /// Only those two fields change, so the file name and everything keyed on it stay the same.
    func refreshFromEuropePMC(_ p: Paper) {
        guard p.journal == .pubmed, let pmid = p.knownPMID else { return }
        Task {
            guard let full = try? await PubMedClient().details(pmids: [pmid]).first,
                  var current = collected[p.id] else { return }
            let before = (current.isOpenAccess, current.pmcid)
            current.isOpenAccess = full.isOpenAccess
            if current.pmcid == nil { current.pmcid = full.pmcid }
            guard before != (current.isOpenAccess, current.pmcid) else { return }
            collected[p.id] = current
            storeCollection()
        }
    }

    /// Adds the page as a link, for pages with no identifiable paper (only when the user asks).
    func addPageAsLink(_ item: BrowserAdd) async {
        var d = ManualPaperDraft()
        d.title = item.pageTitle ?? item.pageURL?.host() ?? "Web page"
        d.link = item.pageURL?.absoluteString ?? ""
        d.source = item.pageURL?.host() ?? ""
        d.type = "Other"
        if let result = try? await addManualPaper(d) {
            if browserAdd?.id == item.id { browserAdd?.status = .added(result.paper, existed: result.existed) }
        }
    }

    /// DOIs written in an address (…/doi/10.1126/science.abc1234, doi.org links), and Nature's article
    /// ids (nature.com/articles/s41586-024-01234-5 is DOI 10.1038/s41586-024-01234-5).
    static func doisInAddress(_ url: URL) -> [String] {
        let text = url.absoluteString.removingPercentEncoding ?? url.absoluteString
        if let r = text.range(of: #"10\.\d{4,9}/[^\s?#&]+"#, options: .regularExpression) {
            var doi = String(text[r])
            for suffix in ["/pdf", "/full", "/abstract", ".pdf", "/epdf"] where doi.lowercased().hasSuffix(suffix) { doi.removeLast(suffix.count) }
            return [doi]
        }
        if url.host()?.hasSuffix("nature.com") == true, let r = url.path.range(of: #"/articles/([a-z0-9.\-]+?)(\.pdf)?$"#, options: .regularExpression) {
            let id = url.path[r].replacingOccurrences(of: "/articles/", with: "").replacingOccurrences(of: ".pdf", with: "")
            return ["10.1038/" + id]
        }
        return []
    }

    /// Fetches the page once and reads its citation_doi (or dc.identifier) tag.
    static func citationDOI(of url: URL) async -> String? {
        guard url.scheme?.hasPrefix("http") == true, url.pathExtension.lowercased() != "pdf" else { return nil }
        var req = URLRequest(url: url, timeoutInterval: 15)
        req.setValue("WeeklyPapers/1.0 (macOS)", forHTTPHeaderField: "User-Agent")
        guard let (data, response) = try? await URLSession.shared.data(for: req),
              (response as? HTTPURLResponse)?.statusCode == 200,
              (response.mimeType ?? "").contains("html"),
              let html = String(data: data.prefix(400_000), encoding: .utf8) else { return nil }
        for name in ["citation_doi", "dc.identifier", "prism.doi", "bepress_citation_doi"] {
            let pattern = #"<meta[^>]+name=["']"# + NSRegularExpression.escapedPattern(for: name) + #"["'][^>]*content=["']([^"']+)["']"#
            if let re = try? NSRegularExpression(pattern: pattern, options: .caseInsensitive),
               let m = re.firstMatch(in: html, range: NSRange(html.startIndex..., in: html)),
               let r = Range(m.range(at: 1), in: html),
               let doi = PubMedClient.dois(in: String(html[r])).first { return doi }
        }
        return nil
    }

    private static func stripTags(_ s: String) -> String {
        s.replacingOccurrences(of: "<[^>]+>", with: "", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }
}

// MARK: - The bookmarklet

enum Bookmarklet {
    static let name = "Add to Weekly Papers"

    /// Reads the page's identifiers and opens weeklypapers://add. Kept on one line, no comments.
    static let script = #"""
    (function(){var m=function(n){var e=document.querySelector('meta[name="'+n+'" i],meta[property="'+n+'" i]');return e&&e.content?e.content.trim():''};var u=location.href;var doi=m('citation_doi')||m('prism.doi')||m('bepress_citation_doi')||m('dc.identifier.doi')||m('dc.identifier')||m('DC.Identifier');var x=(doi.match(/10\.\d{4,9}\/[^\s"<>]+/)||[])[0]||'';var pmid=m('citation_pmid')||((u.match(/pubmed\.ncbi\.nlm\.nih\.gov\/(\d+)/)||[])[1]||'');var ax=m('citation_arxiv_id')||((u.match(/arxiv\.org\/(?:abs|pdf)\/([0-9]{4}\.[0-9]{4,5}|[a-z\-]+\/[0-9]{7})/i)||[])[1]||'');var t=m('citation_title')||document.title||'';var q=[['doi',x],['pmid',pmid],['arxiv',ax],['title',t.slice(0,300)],['url',u]].filter(function(p){return p[1]}).map(function(p){return p[0]+'='+encodeURIComponent(p[1])}).join('&');location.href='weeklypapers://add?'+q;})();
    """#

    /// The bookmark's address. Spaces and the few characters browsers trip over are escaped.
    static var href: String {
        "javascript:" + script
            .replacingOccurrences(of: "%", with: "%25")
            .replacingOccurrences(of: " ", with: "%20")
            .replacingOccurrences(of: "\"", with: "%22")
    }

    /// A small page with a button to drag to the favourites bar, opened in the default browser.
    @MainActor static func openInstallPage(in folder: URL) {
        let fm = FileManager.default
        let dir = folder.appendingPathComponent("tmp", isDirectory: true)
        try? fm.createDirectory(at: dir, withIntermediateDirectories: true)
        let file = dir.appendingPathComponent("Add-to-Weekly-Papers.html")
        let escapedHref = href.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "'", with: "&#39;")
        let html = """
        <!doctype html><html><head><meta charset="utf-8"><title>Add to Weekly Papers</title>
        <style>
        :root{color-scheme:light dark}
        body{font:15px -apple-system,system-ui,sans-serif;max-width:620px;margin:56px auto;padding:0 20px;line-height:1.5}
        h1{font-size:24px;margin-bottom:4px} p.sub{color:#888;margin-top:0}
        a.bm{display:inline-block;margin:22px 0;padding:10px 18px;border-radius:9px;background:#C2453D;color:#fff;
             font-weight:600;text-decoration:none;cursor:grab}
        ol li{margin:6px 0} kbd{font:13px ui-monospace,monospace;padding:1px 5px;border:1px solid #8886;border-radius:4px}
        textarea{width:100%;height:90px;font:11px ui-monospace,monospace}
        </style></head><body>
        <h1>Add papers from your browser</h1>
        <p class="sub">A button for your favourites bar that adds the paper you're looking at to Weekly Papers.</p>
        <a class="bm" href='\(escapedHref)'>\(name)</a>
        <ol>
          <li>Show the favourites bar: <kbd>⇧⌘B</kbd> in Safari (in Chrome: <kbd>⇧⌘B</kbd>, the bookmarks bar).</li>
          <li><b>Drag the red button above onto the bar.</b></li>
          <li>On a paper's page (Nature, Cell, Science, PubMed, bioRxiv, medRxiv, arXiv…), click <b>\(name)</b>.
              The first time on each site, your browser asks whether it may open Weekly Papers: click <b>Allow</b>.</li>
        </ol>
        <p>Dragging doesn't work? Add any page as a bookmark, choose <b>Edit Address</b> on it, and paste this as its address:</p>
        <textarea readonly onclick="this.select()">\(href.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;"))</textarea>
        <p class="sub">It only reads the page's DOI, PMID or arXiv id and title, and sends them to the app on this Mac.
        Nothing is downloaded and nothing is sent anywhere else.</p>
        </body></html>
        """
        try? html.write(to: file, atomically: true, encoding: .utf8)
        Platform.open(file)
    }
}

// MARK: - The sheet

/// Shown when a paper arrives from the browser: looking up → added (with labels) or not found.
struct BrowserAddSheet: View {
    @Environment(Library.self) private var library
    @Environment(\.openWindow) private var openWindow
    @Environment(\.openPaper) private var openPaper
    @Environment(\.dismiss) private var dismiss
    let item: BrowserAdd

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 8) {
                Image(systemName: "safari").foregroundStyle(.secondary)
                Text("From your browser").font(.headline)
            }
            switch item.status {
            case .lookingUp:
                HStack(spacing: 8) {
                    ProgressView().controlSize(.small)
                    Text("Looking up \(item.request["doi"].map { "DOI \($0)" } ?? item.request["pmid"].map { "PMID \($0)" } ?? item.pageTitle ?? "the paper")…")
                        .lineLimit(2).foregroundStyle(.secondary)
                }
                HStack { Spacer(); Button("Cancel") { close() } }
            case .added(let paper, let existed):
                Label(existed ? "Already in Collections" : "Added to Collections",
                      systemImage: existed ? "bookmark.fill" : "checkmark.circle.fill")
                    .foregroundStyle(existed ? .orange : .green)
                    .font(.callout.weight(.semibold))
                VStack(alignment: .leading, spacing: 4) {
                    Text(paper.displayJournal + (paper.date.isEmpty ? "" : " · \(paper.date)"))
                        .font(.caption).foregroundStyle(.secondary)
                    Text(paper.title).font(Palette.titleFont(16)).fixedSize(horizontal: false, vertical: true)
                    if !paper.authors.isEmpty {
                        Text(paper.authors.joined(separator: ", ")).font(.caption).foregroundStyle(.secondary).lineLimit(2)
                    }
                }
                Divider()
                Text("Labels").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                LabelPicker(paper: paper)
                    .frame(maxHeight: 220)
                HStack {
                    Button("Open Paper") { openPaper(paper.id); close() }
                    Spacer()
                    Button("Done") { close() }.keyboardShortcut(.defaultAction)
                }
            case .failed(let reason):
                Label("Couldn't identify the paper", systemImage: "questionmark.circle")
                    .foregroundStyle(.orange).font(.callout.weight(.semibold))
                Text(reason).fixedSize(horizontal: false, vertical: true)
                if let t = item.pageTitle { Text("Page: \(t)").font(.caption).foregroundStyle(.secondary).lineLimit(2) }
                HStack {
                    if item.pageURL != nil {
                        Button("Add the Page as a Link") { Task { await library.addPageAsLink(item) } }
                            .help("Adds it to Collections with the page's title and address (no authors or date)")
                    }
                    Spacer()
                    Button("Close") { close() }.keyboardShortcut(.defaultAction)
                }
            }
        }
        .padding(20)
        .frame(width: 460)
    }

    private func close() {
        library.browserAdd = nil
        dismiss()
    }
}
