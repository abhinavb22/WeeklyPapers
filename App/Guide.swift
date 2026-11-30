import Foundation

/// The user guide: a short quick start (shown on first launch) and one topic per page/feature, shown in
/// Settings → Guide. Text uses **bold** for buttons and places.
struct GuideTopic: Identifiable, Hashable {
    let id: String
    let title: String
    let symbol: String
    let intro: String
    let sections: [GuideSection]
}

struct GuideSection: Hashable {
    let heading: String
    let points: [String]
}

enum Guide {
    /// The first-launch quick start: the few things to set up before using the app.
    static let quickStart: [(symbol: String, title: String, text: String)] = [
        ("folder", "Choose your folder",
         "**Settings → Downloads → Choose…** Saved papers, label folders, notes and citations all go here. A synced folder (iCloud Drive, Google Drive) works well."),
        ("key", "Add a free Springer Nature API key",
         "Get one at **dev.springernature.com** (free for non-commercial use), paste it in **Settings → Data** and click **Test**. It brings Nature's abstracts, article types and subjects. Everything else needs no key."),
        ("line.3.horizontal.decrease.circle", "Add your topics",
         "**Settings → Filters → Topics**: a name and keywords, e.g. *mitochondri\\*, mtDNA*. Topics filter the weekly issues and pull in matching PubMed papers and bioRxiv preprints."),
        ("building.columns", "Set up library access (optional)",
         "For paywalled PDFs: paste your library's proxy prefix in **Settings → Downloads**, or sign in through your institution there."),
        ("person.2", "Follow people (optional)",
         "**Settings → People**: add researchers by name; **Find ORCID** makes matching exact."),
        ("rectangle.on.rectangle", "Add the widgets",
         "Right-click the desktop → **Edit Widgets** → search **Weekly Papers** (news and your reading list)."),
    ]

    static let topics: [GuideTopic] = [
        GuideTopic(id: "start", title: "Getting started", symbol: "sparkles",
                   intro: "Weekly Papers collects each week's Nature, Science and Cell issues, papers from PubMed and bioRxiv on your topics, and papers by people you follow. You keep what matters in Collections, read and annotate the PDFs, and write notes.",
                   sections: [
                    GuideSection(heading: "Set up once", points: quickStart.map { "**\($0.title).** \($0.text)" }),
                    GuideSection(heading: "The everyday loop", points: [
                        "**Weekly** shows this week's papers. Click a title to read it.",
                        "Click the **bookmark** to keep a paper in **Collections**; **?** keeps it for later; **✕** dismisses it.",
                        "In the reader, **Save file** keeps the PDF in your folder's **saved/**.",
                        "Add **labels**, put papers on **My reading list**, write **notes**, copy **citations** with **“**.",
                    ]),
                    GuideSection(heading: "Updates", points: [
                        "Nature and Cell update on Wednesdays (noon and evening), Science on Thursdays, PubMed, bioRxiv and People on Sunday mornings. Opening the app between those times doesn't go online.",
                        "**Refresh** (⌘R) checks the journals now.",
                    ]),
                   ]),

        GuideTopic(id: "weekly", title: "Weekly", symbol: "calendar",
                   intro: "This week's issues, plus last week's PubMed papers and bioRxiv preprints that match your topics.",
                   sections: [
                    GuideSection(heading: "Reading the list", points: [
                        "Rows under **Weekly** show one journal at a time: Nature, Science, Cell, PubMed, bioRxiv.",
                        "The type chips at the top (Research, Reviews, News…) and the **topic chips** filter the list. **Edit topics** opens Settings.",
                        "Click a summary to read all of it; click the title to open the paper.",
                    ]),
                    GuideSection(heading: "Sorting through it", points: [
                        "**Bookmark** adds the paper to Collections.",
                        "**?** moves it to **Come back later** at the top. It stays there after the issue moves on.",
                        "**✕** moves it to **Dismissed** at the bottom; **↩** brings it back. Papers your field filters skip are there too.",
                    ]),
                    GuideSection(heading: "Topics and fields", points: [
                        "**Settings → Filters**: topics use comma-separated keywords; end a word with * to match any ending.",
                        "Untick fields you never want (e.g. Physics). A paper is skipped only when every field it's filed under is unticked.",
                        "**Settings → PubMed** chooses the journals PubMed papers come from and turns bioRxiv on or off.",
                    ]),
                   ]),

        GuideTopic(id: "people", title: "People", symbol: "person.2",
                   intro: "Papers by researchers you follow, from PubMed and this week's issues.",
                   sections: [
                    GuideSection(heading: "Following someone", points: [
                        "**Settings → People → Add a person**: surname and first name (or initials), plus an optional word from their affiliation.",
                        "**Find ORCID** looks the name up in the ORCID registry. With an ORCID iD, only that person's papers count; without one, papers match by name.",
                        "Choose how far back to show papers (**Show their papers from**), and whether to search only your chosen PubMed journals.",
                    ]),
                    GuideSection(heading: "In the app", points: [
                        "**People** in the sidebar lists all their papers together; each row has a purple tag with the person's name.",
                        "New papers are added every Sunday; the list is never replaced.",
                        "The **People** chip in Weekly shows only their papers from this week.",
                    ]),
                   ]),

        GuideTopic(id: "collections", title: "Collections", symbol: "bookmark",
                   intro: "Your own library: every paper you bookmark, save or label, from any week.",
                   sections: [
                    GuideSection(heading: "Adding papers", points: [
                        "Click the **bookmark** on any paper (Weekly, People, Imports, the reader).",
                        "Saving a PDF or adding a label also adds the paper.",
                        "**Imports** finds older papers (see Imports).",
                    ]),
                    GuideSection(heading: "Filtering", points: [
                        "**Saved** shows only papers with a PDF in saved/.",
                        "**+ Filter** adds a label filter; with two or more, choose **Any** or **All**. **No label** shows papers waiting for one.",
                        "Search (top right) looks through titles and summaries.",
                    ]),
                    GuideSection(heading: "Removing", points: [
                        "**✕** moves a paper to **Removed** at the bottom for a week; **↩** keeps it. After a week it leaves Collections (a saved PDF goes to the Trash).",
                        "Right-click → **Remove from Collections** removes it straight away (asks first if it's saved).",
                    ]),
                    GuideSection(heading: "Exporting", points: [
                        "**Export ZIP** (end of the filter bar) copies the saved PDFs of the papers shown, or everything with label folders.",
                        "**Export Citations…** (toolbar): see Citations.",
                    ]),
                   ]),

        GuideTopic(id: "labels", title: "Labels", symbol: "tag",
                   intro: "Your own tags for papers in Collections. A paper can have several.",
                   sections: [
                    GuideSection(heading: "Adding a label", points: [
                        "Click **+ Label** on a row (or right-click → **Labels → Type a Label…**).",
                        "Type a name: an existing label gets ticked, a new one is created. Press Return.",
                        "Use **No label** in the filter bar to find papers that still need one.",
                    ]),
                    GuideSection(heading: "Managing labels", points: [
                        "Right-click a label chip: **Rename…**, **Show in Finder**, **Export as ZIP…**, **Delete Label** (papers and PDFs stay).",
                        "For saved papers, each label is a folder in **files/** with aliases to the PDFs in saved/, so you can browse them in Finder.",
                    ]),
                   ]),

        GuideTopic(id: "saving", title: "Saving & downloads", symbol: "arrow.down.circle",
                   intro: "What gets downloaded, where it goes and how long it stays.",
                   sections: [
                    GuideSection(heading: "Your folder", points: [
                        "**saved/**: PDFs you keep with **Save file**, named like *Wang_2026_Cell_Mitochondrial-ATP….pdf*.",
                        "**files/**: one folder per label, with aliases to saved/.",
                        "**tmp/**: PDFs fetched for reading. Deleted after 30 days unless you save them.",
                        "**Notes/** and **Citations/**: your notes and citation details.",
                        "Change the folder in **Settings → Downloads**.",
                    ]),
                    GuideSection(heading: "Getting PDFs", points: [
                        "Opening a paper fetches its PDF into tmp/. **Save file** in the reader moves a copy to saved/.",
                        "**Automatic downloads** (Settings → Downloads): fetch Nature's open-access papers ahead of time, for everything or only chosen topics/people, or nothing.",
                        "Science and Cell (and bioRxiv) only give PDFs to a real browser: the paper opens there, and for the next **5 minutes** the app looks in Downloads for that PDF, moves it in, then stops looking. Or drop the PDF on the reader, or use **Use downloaded PDF…**.",
                        "Cell full issues: **Get this Cell issue…**, then Cell's own **Download full issue**.",
                    ]),
                    GuideSection(heading: "Paywalled papers", points: [
                        "**Settings → Downloads → Library access**: your library's proxy prefix, or sign in through your institution. Only session cookies are kept (in your Keychain), never your password.",
                    ]),
                   ]),

        GuideTopic(id: "reader", title: "Reading & notes", symbol: "doc.richtext",
                   intro: "The reader shows the PDF with your highlights, comments and notes.",
                   sections: [
                    GuideSection(heading: "Reading", points: [
                        "**Page** shows whole pages; **Column** zooms so one text column fills the pane, starting on the left. Click Column again to refit after zooming.",
                        "Zoom with pinch, ⌘-scroll or ⌘+ / ⌘−; ⌘0 fits again.",
                        "**Add PDF Pane** opens another view of the same paper (up to three panes with the notes). The layout button arranges them: side by side, stacked, or three-pane layouts; **Rotate Panes** swaps places. Drag a divider to resize.",
                    ]),
                    GuideSection(heading: "Marking up", points: [
                        "Select text, then right-click → **Highlight**, **Underline** or **Add Comment…** (or use the toolbar). Marks are saved into the PDF.",
                        "The comments pane lists comments beside the text.",
                    ]),
                    GuideSection(heading: "Notes", points: [
                        "**Notes** (⇧⌘N) opens a Markdown note for the paper, saved as *Notes/<paper>.md*, ready for Obsidian.",
                        "Write a few lines under **My summary**; they show above the abstract in Collections and My reading list.",
                        "**Live** formats as you type; **Reading** shows the finished note; the sun/moon switches the theme.",
                        "Paste a screenshot or drop a picture into the note; **+** adds a picture or a table. The quote button adds the selected PDF text with its page.",
                        "The PDF menu: **Export as PDF…**, or **Add Notes to Paper** (pages at the end of the PDF; adding again replaces them).",
                        "**Detach** moves the notes into their own window (e.g. on a second display); drag it back onto the paper's window to put it back.",
                    ]),
                   ]),

        GuideTopic(id: "reading", title: "My reading list", symbol: "checklist",
                   intro: "The papers you mean to read next, in your order.",
                   sections: [
                    GuideSection(heading: "Using it", points: [
                        "In Collections, click the list button on a paper to add it.",
                        "Drag papers to change the order. Tick the circle when you've read one; it moves down to **Read**.",
                        "Each paper shows your summary and the start of its abstract; click the title to open it.",
                        "The **My Reading List** widget shows your next five and lets you tick them off.",
                    ]),
                   ]),

        GuideTopic(id: "imports", title: "Imports", symbol: "square.and.arrow.down",
                   intro: "Find papers outside this week's lists and add them to Collections.",
                   sections: [
                    GuideSection(heading: "Search", points: [
                        "Fill in any of **Title**, **Author**, **Journal** or **PMID**. PubMed, bioRxiv and arXiv are searched together.",
                        "Click **Add to Collections** on a result.",
                    ]),
                    GuideSection(heading: "From your PDFs", points: [
                        "Drop PDFs on the Imports page (or **Import PDFs…**). Each is identified from its DOI or title; ones it can't identify for sure are rejected with the reason.",
                        "**Add manually…** for technical reports, theses and anything not in those databases: a PDF plus the details you type.",
                    ]),
                   ]),

        GuideTopic(id: "citations", title: "Citations", symbol: "quote.opening",
                   intro: "Every paper in Collections has its citation details kept in Citations/citations.json.",
                   sections: [
                    GuideSection(heading: "One paper", points: [
                        "Click **“** after a paper's title to copy its citation.",
                        "Choose the style in the menu bar: **Citations → Copy Citations As** (Nature, Cell, Science, APA, NLM, RIS or BibTeX).",
                    ]),
                    GuideSection(heading: "Many papers", points: [
                        "Collections → **Export Citations…**: the papers shown or all of Collections, untick any, then pick a format.",
                        "**RIS** opens in EndNote, Zotero and Mendeley; **BibTeX** for LaTeX and Zotero; or a reference list in a journal's style (saved as rich text, or copied).",
                    ]),
                   ]),

        GuideTopic(id: "widgets", title: "Widgets", symbol: "rectangle.on.rectangle",
                   intro: "Two widgets: this week's news, and your reading list.",
                   sections: [
                    GuideSection(heading: "Adding them", points: [
                        "Right-click the desktop → **Edit Widgets** → search **Weekly Papers**.",
                    ]),
                    GuideSection(heading: "Using them", points: [
                        "**News**: one news item at a time; ‹ › to step through; it changes by itself (**Settings → Widget** sets how often). Click to open the paper.",
                        "**My Reading List**: click a title to open it, the circle to mark it read, anywhere else to open the reading list.",
                    ]),
                   ]),
    ]
}
