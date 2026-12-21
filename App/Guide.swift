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
    #if os(macOS)
    private static let widgetsHowTo = "Right-click the desktop → **Edit Widgets** → search **Weekly Papers** (news and your reading list)."
    #else
    private static let widgetsHowTo = "Touch and hold the Home Screen → **Edit** → **Add Widget** → search **Weekly Papers** (news and your reading list)."
    #endif

    /// The first-launch quick start: the few things to set up before using the app.
    static let quickStart: [(symbol: String, title: String, text: String)] = [
        ("folder", "Choose your folder",
         "The app asks for it when you first open it (change it later in **Settings → Downloads → Choose…**). Your saved papers, label folders, notes and citations are stored there. A synced folder (iCloud Drive, Google Drive) works well. Nothing is written to Downloads."),
        ("key", "Add a free Springer Nature API key",
         "Get one at **dev.springernature.com** (free for non-commercial use), paste it in **Settings → Data** and click **Test**. It brings Nature's abstracts, article types and subjects. Everything else needs no key."),
        ("line.3.horizontal.decrease.circle", "Add your topics",
         "**Settings → Filters → Topics**: a name and keywords, e.g. *mitochondri\\*, mtDNA*. Topics filter the weekly issues and pull in matching PubMed papers and bioRxiv, medRxiv and arXiv preprints."),
        ("building.columns", "Set up library access (optional)",
         "For paywalled PDFs: in **Settings → Downloads**, choose your university (its proxy prefix fills in), paste your library's prefix if it isn't listed, or sign in through your institution there."),
        ("person.2", "Follow people (optional)",
         "**Settings → People**: add researchers by name; **Find ORCID** makes matching exact."),
        ("rectangle.on.rectangle", "Add the widgets",
         widgetsHowTo),
    ]

    static let topics: [GuideTopic] = [
        GuideTopic(id: "start", title: "Getting started", symbol: "sparkles",
                   intro: "Weekly Papers collects each week's Nature, Science and Cell issues (and any other field's go-to journals you tick), papers from PubMed, bioRxiv, medRxiv and arXiv on your topics, and papers by people you follow. You keep what matters in Collections, read and annotate the PDFs, and write notes.",
                   sections: [
                    GuideSection(heading: "Set up once", points: quickStart.map { "**\($0.title).** \($0.text)" }),
                    GuideSection(heading: "The everyday loop", points: [
                        "**Weekly** shows this week's papers. Click a title to read it.",
                        "Click the **bookmark** to keep a paper in **Collections**; **?** keeps it for later; **✕** dismisses it.",
                        "In the reader, **Save file** keeps the PDF in your folder's **Papers/**.",
                        "Add **labels**, put papers on **My reading list**, write **notes**, copy **citations** with **“**.",
                        "Click **?** at the top of a page for a quick tour of it.",
                    ]),
                    GuideSection(heading: "Updates", points: [
                        "Nature and Cell update on Wednesdays (noon and evening), Science on Thursdays, PubMed, bioRxiv, medRxiv, arXiv and People on Sunday mornings. Opening the app between those times doesn't go online. Change these times in Settings → Data → Update Times.",
                        "**Refresh** (⌘R) checks the journals now.",
                    ]),
                   ]),

        GuideTopic(id: "weekly", title: "Weekly", symbol: "calendar",
                   intro: "This week's issues, plus last week's PubMed papers and bioRxiv, medRxiv and arXiv preprints that match your topics.",
                   sections: [
                    GuideSection(heading: "Reading the list", points: [
                        "Rows under **Weekly** show one journal at a time: Nature, Science, Cell, PubMed, bioRxiv, medRxiv, arXiv.",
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
                        "**Settings → Data** turns PubMed, bioRxiv, medRxiv and arXiv on or off; **Settings → PubMed** chooses the journals PubMed papers come from.",
                        "**Settings → Data → Weekly Journals** adds the go-to journals of other fields (NEJM, JACS, PRL, PNAS and more), for a broad view beyond your own research.",
                        "Clicking a **PubMed paper** opens the journal's own page (via its DOI, through your library proxy if set) in your browser. Download the PDF there; it's picked up from Downloads.",
                    ]),
                   ]),

        GuideTopic(id: "people", title: "People", symbol: "person.2",
                   intro: "Papers by researchers you follow, from PubMed and this week's issues.",
                   sections: [
                    GuideSection(heading: "Following someone", points: [
                        "**Settings → People → Add a person**: surname and first name (or initials), plus an optional word from their affiliation.",
                        "**Find ORCID** looks the name up in the ORCID registry. With an ORCID iD, their papers come from **Europe PMC** (the iD on the paper or claimed on their ORCID record), so namesakes never show; without one, papers match by name.",
                        "**Find their papers with → Europe PMC + OpenAlex** also adds papers OpenAlex has grouped under their profile without the iD (often as a middle author). It finds more, but updating People takes longer.",
                        "Choose how far back to show papers (**Show their papers from**), and whether to search only your chosen PubMed journals.",
                    ]),
                    GuideSection(heading: "In the app", points: [
                        "**People** in the sidebar lists all their papers together; each row has a purple tag with the person's name.",
                        "To see only some people's papers, click their **name chips** at the top of the People page (each shows a count); **Show all** brings everyone back.",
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
                        "**Saved** shows only papers with a PDF in Papers/.",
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
                    GuideSection(heading: "Groups", points: [
                        "Type **Group:Label** to put a label in a group, like **People:Vamsi Mootha** or **OxPhos:Complex-I**. Groups can go several levels deep.",
                        "Filtering by a group shows the papers in it and in every label inside it.",
                        "In **+ Filter → Manage…**, tick labels and click **Group…** to put them in a group: with ETC, OxPhos:Complex-I becomes ETC:OxPhos:Complex-I. **Ungroup** moves the labels inside up a level; **Rename…** can move a label by changing its group part.",
                        "On disk each group is a folder, with a subfolder for each label inside it: Collections/People/Vamsi Mootha/.",
                    ]),
                    GuideSection(heading: "Managing labels", points: [
                        "Right-click a label chip: **Rename or Move…**, **Put in a Group…**, **Show in Finder**, **Export as ZIP…**, **Manage Labels…**, **Delete** (papers and PDFs stay).",
                        "For saved papers, each label is a folder in **Collections/** with aliases to the PDFs in Papers/, so you can browse them in Finder.",
                    ]),
                   ]),

        GuideTopic(id: "saving", title: "Saving & downloads", symbol: "arrow.down.circle",
                   intro: "What gets downloaded, where it goes and how long it stays.",
                   sections: [
                    GuideSection(heading: "Your folder", points: [
                        "**Papers/**: PDFs you keep with **Save file**, named like *Wang_2026_Cell_Mitochondrial-ATP….pdf*.",
                        "**Papers/<paper>_Supplementary/**: the paper's supplementary files, any type.",
                        "**Collections/**: one folder per label, with aliases to Papers/.",
                        "**.weeklypapers/** (hidden): a backup of your Collections, labels, reading list, triage and settings, updated as you work. After a reinstall or on a new Mac, choose the same folder and click **Resume** to pick up where you left off. Your Springer key and library sign-in aren't in it.",
                        "**tmp/**: PDFs fetched for reading. Deleted after 30 days unless you save them.",
                        "**Notes/** and **Citations/**: your notes and citation details.",
                        "Change the folder in **Settings → Downloads**.",
                    ]),
                    GuideSection(heading: "Supplementary files", points: [
                        "Drop files on a paper in the list, or right-click it and choose **Add Supplementary Files…**. One PDF or many files of any type (spreadsheets, videos, zips, folders).",
                        "If the paper has no PDF saved yet, dropping its PDF makes it the **main PDF**. Drop several files and a window lists them: choose which PDF is the main text (if any) and untick files to leave out; the rest become supplementary files.",
                        "A single PDF that doesn't look like the paper (its title and DOI aren't on the first pages) isn't made the main PDF without asking.",
                        "You can keep supplementary files without the paper's PDF; the app asks first and marks the paper **No main PDF saved** until you add it.",
                        "They're copied into **Papers/<paper>_Supplementary/**. You can also put files there in Finder.",
                        "A **Supplementary** link appears under the authors. When the folder holds a single PDF, it opens in a reader window with all the same tools as the paper: highlights, underlines, comments, column view, extra panes and notes. With several files, it asks which one; PDFs open in the app, other files in their usual app.",
                        "Notes opened from a supplementary PDF are the paper's own notes, so you keep adding to the same note. Quotes from it are marked **Suppl. p. 3**.",
                        "The reader's 📎 **Supplementary** button opens them too; in a supplementary window, **Main paper** takes you back to the paper.",
                        "Removing a paper from Collections moves its supplementary folder to the Trash.",
                        "Right-click a paper and choose **Manage Files…** to see all its saved files: switch any PDF between **Main text** and **Supplementary**, or move a file to the Trash.",
                    ]),
                    GuideSection(heading: "Getting PDFs", points: [
                        "Opening a paper fetches its PDF into tmp/. **Save file** in the reader moves a copy to Papers/.",
                        "**Automatic downloads** (Settings → Downloads): fetch Nature's open-access papers ahead of time, for everything or only chosen topics/people, or nothing.",
                        "Science and Cell (and bioRxiv and medRxiv) only give PDFs to a real browser: the paper opens there, and for the next **5 minutes** the app looks in Downloads for that PDF, moves it in, then stops looking. Or drop the PDF on the reader, or use **Use downloaded PDF…**.",
                        "Cell full issues: **Get this Cell issue…**, then Cell's own **Download full issue**.",
                    ]),
                    GuideSection(heading: "Paywalled papers", points: [
                        "**Settings → Downloads → Library access**: choose your university from the list to fill in its proxy prefix, or paste your library's own prefix, or sign in through your institution. Only session cookies are kept (in your Keychain), never your password.",
                    ]),
                   ]),

        GuideTopic(id: "reader", title: "Reading & notes", symbol: "doc.richtext",
                   intro: "The reader shows the PDF with your highlights, comments and notes.",
                   sections: [
                    GuideSection(heading: "Reading", points: [
                        "The **page** button switches between whole pages and single columns: both columns in its icon are filled for page view, the left one only for column view, which zooms so one text column fills the pane, starting on the left. ⌘0 refits the column after zooming.",
                        "Zoom with pinch, ⌘-scroll or ⌘+ / ⌘−; ⌘0 fits again.",
                        "⌘` switches between paper windows and the main window; ⌘1 brings the main window back, even after you've closed it.",
                        "**Add PDF Pane** opens another view of the same paper (up to three panes with the notes). The layout button arranges them: side by side, stacked, or three-pane layouts; **Rotate Panes** swaps places. Drag a divider to resize. Point at the extra pane for two corner buttons: one moves it to its own window, **✕** closes it.",
                    ]),
                    GuideSection(heading: "Marking up", points: [
                        "Select text, then right-click → **Highlight**, **Underline** or **Add Comment…** (or use the toolbar). Marks are saved into the PDF.",
                        "**Comments & Highlights** (the button at the right-hand end of the toolbar) opens one pane beside the PDF. **Comments** shows each comment next to its text; **All Marks** lists every highlight, underline, comment and drawing — click one to jump to it.",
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

        GuideTopic(id: "notes", title: "Notes", symbol: "note.text",
                   intro: "Every note you've written, in one place.",
                   sections: [
                    GuideSection(heading: "Using it", points: [
                        "**Notes** in the sidebar lists the notes in your folder's **Notes/**, most recently edited first, with each paper's title, journal and your summary (or the start of the note).",
                        "Click a note to open it on the right in the same editor as the reader: **Source**, **Live** or **Reading**, day or night. It saves as you type.",
                        "The **PDF** button at the right of a note in the list opens the paper in its own window. If you edit the note there too, both stay in step. Right-click a note to show it in Finder, open it in Obsidian, or move it to the Trash.",
                        "The search field searches titles and the notes' text.",
                    ]),
                    GuideSection(heading: "Standalone notes", points: [
                        "**All / Linked / Standalone** at the top of the list: linked notes belong to a paper; standalone notes are your own, e.g. one theme across several papers.",
                        "Right-click a standalone note → **Rename…** to change its title and file name.",
                        "Under **Standalone**, **New standalone note** asks for a title and creates Notes/<title>.md with just the title (and properties at the top).",
                        "Your **Collections** fill the bottom half of the list (hide them with the bookmark button); search them, or tap label chips to show only papers with those labels. Click a paper to open it with your standalone note beside it, ready for quotes; **+** adds the paper to the note.",
                        "In a standalone note, the **paper button** adds a line for a paper (authors, year, journal, title, DOI link) at the cursor. **+** inserts pictures and tables; the PDF button exports the note.",
                        "While reading, the notes pane has **This paper / Standalone** at the top. Switch to Standalone to write in a standalone note (pick one or make a new one); the quote button then adds the selected text with the paper's name and page.",
                        "Notes made in Obsidian count as standalone too, unless they name a paper (pdf or doi property).",
                    ]),
                   ]),

        GuideTopic(id: "imports", title: "Imports", symbol: "square.and.arrow.down",
                   intro: "Find papers outside this week's lists and add them to Collections.",
                   sections: [
                    GuideSection(heading: "Search", points: [
                        "Fill in any of **Title**, **Author**, **Journal** or **PMID**. PubMed, bioRxiv, medRxiv and arXiv are searched together.",
                        "Click **Add to Collections** on a result.",
                    ]),
                    GuideSection(heading: "From your PDFs", points: [
                        "Drop PDFs on the Imports page (or **Import PDFs…**). Each is identified from its DOI or title; ones it can't identify for sure are rejected with the reason.",
                        "**Add manually…** for technical reports, theses and anything not in those databases: a PDF plus the details you type.",
                    ]),
                    GuideSection(heading: "From your browser", points: [
                        "**Settings → Downloads → Browser button → Set Up…** opens a page with an **Add to Weekly Papers** button: drag it onto Safari's favourites bar (⇧⌘B shows it). Works in Chrome and Firefox too.",
                        "On a paper's page, click it. The app reads the page's DOI (or PMID, arXiv id), finds the paper and adds it to Collections, then lets you pick labels.",
                        "The first time on each site the browser asks whether it may open Weekly Papers: click **Allow**.",
                        "Only the paper's details are looked up; nothing is downloaded. Papers outside PubMed, bioRxiv, medRxiv and arXiv are added from their DOI record.",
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

        GuideTopic(id: "sync", title: "Using two Macs", symbol: "arrow.triangle.2.circlepath",
                   intro: "Use Weekly Papers on more than one Mac (say an iMac and a MacBook Air) and keep them the same, through your own folder and a sync service you already have.",
                   sections: [
                    GuideSection(heading: "Setting it up", points: [
                        "On the first Mac, move your Weekly Papers folder into **iCloud Drive** (or Dropbox, Google Drive, OneDrive, Syncthing). Then choose it again in **Settings → Downloads → Choose…**.",
                        "Turn on **Settings → Sync → Sync this Mac through my folder**.",
                        "On the other Mac, wait until the folder has finished syncing there, install the app, and choose the same folder. The app asks to sync with the first Mac: click **Turn On Sync**.",
                        "Add your Springer key and library sign-in on the second Mac too; they're kept in each Mac's Keychain and never sync.",
                    ]),
                    GuideSection(heading: "What stays the same", points: [
                        "Through the app: Collections with labels and dates added, ✕'d papers, your reading list with read ticks and order, Come back later / Dismissed, topics, people, journals, filters and other settings.",
                        "As files in the folder: PDFs with your highlights and comments, supplementary files, notes and their pictures, citations, label folders.",
                        "Each Mac fetches the weekly issues itself, and keeps its own last-read pages, window positions and downloads for reading (tmp/ moves into the app's own storage while syncing is on).",
                    ]),
                    GuideSection(heading: "How it works", points: [
                        "Each Mac writes its own file in **.weeklypapers/sync/** and reads the others'. For every paper, label or setting the newest change wins, so the Macs end up the same. No two Macs write the same file, so the sync service never has to choose between them.",
                        "The app looks for the other Macs' changes every 15 seconds; how soon they arrive depends on the sync service (usually under a minute).",
                        "The first time a Mac joins, both Macs' Collections are combined. Where both have a different setting, the Mac that was syncing first keeps its own.",
                    ]),
                    GuideSection(heading: "Good to know", points: [
                        "Don't edit the same note, or highlight the same PDF, on both Macs at once: the sync service may keep two copies of the file.",
                        "In iCloud Drive, right-click the folder → **Keep Downloaded**, so PDFs are on the Mac when you're offline.",
                        "Label folders hold Finder aliases. They open on both Macs when your user name is the same on both; the labels themselves always sync.",
                        "A Mac you no longer use: **Settings → Sync → Forget**.",
                        "Turning sync off keeps everything as it is on this Mac; it just stops sharing changes.",
                    ]),
                   ]),

        GuideTopic(id: "ipad", title: "iPad & Apple Pencil", symbol: "applepencil",
                   intro: "The same app runs on an iPad. It joins your Macs through the same folder, so you can read and annotate papers and write notes, by hand too, on the iPad.",
                   sections: [
                    GuideSection(heading: "Setting it up", points: [
                        "Your Weekly Papers folder has to be in **iCloud Drive**: the iPad can't reach a folder that's only on a Mac. Move it there on the Mac first (see **Using two Macs**).",
                        "On the iPad, choose the folder when the app asks (or in **Settings → Downloads → Choose…**): in Files, open **iCloud Drive** and select the Weekly Papers folder.",
                        "Turn on sync when the app asks, then add your Springer key and library access on the iPad too.",
                    ]),
                    GuideSection(heading: "Writing on PDFs", points: [
                        "In the reader, tap **Pencil** to write on the pages. Apple's tools appear: pen, marker, eraser, lasso and ruler.",
                        "Only the Pencil draws, so your fingers still scroll and zoom. To draw with a finger, turn it on in **Settings → Appearance**.",
                        "Tap **Pencil** again, or close the paper, to save. Your writing is saved into the PDF as ordinary annotations, so it shows on your Macs, in Preview and in other PDF apps, and appears as **Drawing** in the marks list. Tap **Pencil** later to change it.",
                        "Highlight, underline and comment work as on the Mac: select text, then choose from the menu, or turn on a tool first.",
                    ]),
                    GuideSection(heading: "Handwriting in notes", points: [
                        "In a note, **+ → Handwriting** opens a page to write or draw on. **Done** puts it in the note as a picture.",
                        "Tap the picture later to change it. It's saved in **Notes/attachments/** as a picture (which your Macs and Obsidian show) plus a .drawing file that keeps it editable.",
                        "You can also write with the Pencil straight into the text: iPadOS turns it into typing (Scribble).",
                    ]),
                    GuideSection(heading: "Mac only for now", points: [
                        "Imports, citation export, Cell full issues, extra PDF panes and layouts, single-column view, notes in their own window, PDF export of notes and the page tours.",
                        "Don't edit the same note or PDF on the iPad and a Mac at the same moment: the sync service may keep two copies.",
                    ]),
                   ]),
    ]
}
