# Weekly Papers — Mac and iPad app spec

A Mac app and widget showing the current issues of **Nature**, **Science** (both weekly) and **Cell** (every two
weeks): research papers, reviews and news. Journals can be switched on/off in Settings → Data.
Intended to be shared for free, non-commercially.

## Data sources (no page scraping)
- **Crossref** (open metadata, no key): latest printed issue, titles, authors, dates, DOIs,
  open-access status (Creative Commons licence). Corrections/retractions are dropped.
- **Springer Nature Meta API v2** (free key, non-commercial): abstracts, article types, subject tags.
  Batched 25 DOIs per request (~3 requests per issue; free plan: 500/day). Key stored in the Keychain.
- **Crossref abstracts**: Science deposits abstracts with Crossref (Cell doesn't).
- **Journal TOC RSS feeds** (Science eTOC, Cell current.rss): each item's own type label; Cell's feed
  also has a short summary per paper (used as the summary) and the PII used for PDF links.
- **OpenAlex** (free, no key): coarse type, subject areas (mapped onto the field filters) and abstracts
  of open-access papers, for every journal.
- **Nature subject RSS feeds** (`nature.com/subjects/<slug>/nature.rss`): extra field membership for Nature.
- The publisher's site only when the user opens or downloads a paper. Science and Cell answer plain
  requests with a bot check (403), so their PDFs open in the in-app browser; background downloads are Nature-only.
- No cover image or cover story (those came from scraping and aren't in the APIs).

## Name and branding
- App name **Weekly Papers**; bundle `com.weeklypapers.app`, app group `2535BCAZHN.weeklypapers`,
  URL scheme `weeklypapers://open?id=<article id>`.
- The journal name appears only as a plain source label ("Nature · Article"), not styled like its logo.

## Regular-browser flow (Cell, Science, and any page that fails in the app)
- Science shows a human/robot check that the built-in browser can't display (blank page), so Science
  PDFs also open in the user's default browser. Downloaded files named "science.<id>.pdf" are picked up.
- Cell's site doesn't work in the built-in browser (redirect loops / "use your default browser"), so
  Cell PDFs open in the user's default browser. The reader waits, watching ~/Downloads: a new PDF whose
  name contains the paper's PII is imported automatically; any other new PDF is offered as a suggestion.
  The PDF can also be dropped on the window or picked with "Use downloaded PDF…".
- Imported PDFs are copied into the download folder and marked as downloaded.

## Cell full issues
- Cell's "Download full issue" gives a ZIP of per-paper PDFs named after the first 50 characters of
  each title ("Cell Press_20261127/Mitochondrial-ATP-promotes-T-cell-differentiation-.pdf").
- Downloads is only watched after the user clicks "Get full issue" (Cell page bar, sidebar menu,
  reader, Settings): for up to 5 minutes, only "Cell Press_…" folders/ZIPs created after the click,
  waiting until a folder's contents stop changing. The first one is moved into
  Application Support/Full issues ("yyyy-MM-dd Cell Press_…") and the watch stops. Never at launch,
  refresh or app activation. The Cell bar shows the countdown with a Stop button.
- The reader's single-PDF watcher (after "Open in browser") also stops after 5 minutes or once the
  PDF is found, and only copies (never moves) files from Downloads.
- PDFs are matched to papers by title (ASCII letters/digits prefix match; must be unique).
  Matched Cell papers open directly; Download copies the PDF to the user's folder (kept).
- Bundles are deleted 30 days after import. Settings → Downloads lists them with a Delete now button.
- "Get full issue" opens the issue page (from the feed's issue identifier) in the default browser:
  Cell page bar, sidebar context menu, reader panel and Settings.
- The app does not try to get around publishers' bot checks.

## Look (Palette.swift)
- Desktop app: Settings → Appearance → Light or dark: Light, Dark or Match system (the default). It applies at once to every window and is this device's own: not synced or backed up. Notes keep their own day/night switch, and Mac widgets follow macOS.
- Desktop app, dark: neutral charcoal rather than the slate below, which is the Swift app's. Page and toolbar #1C1C1E, sidebar #252527, row hover #29292B, fields #303033, dividers #343437; title #F0F0F2,
  abstract #B4B4B9, authors #8C8C92. Toned-down accents: blue #4F9FEE, red #EA6E66, purple #C072E0, orange #EDA052, indigo #8591EE, cyan #62C4DE, green #5CC47A. Chosen chips have a thin outline (55%) and a faint fill (10%).
- Desktop app, light: green (filters, labels, ticks, status messages) is Forest #23784A, not the bright system green.
- Text levels: title #ECEEF2 (Charter 18.5 pt by default (New York 17 pt medium also offered); Settings → Appearance offers Charter, Iowan Old Style, Georgia, Baskerville), abstract #A6ACB8 (13 pt, 2 lines, click to expand,
  max ~72 characters/line = 560 pt), authors #727987 (11 pt). Light mode has matching darker values.
- Slate ink page #1A1D24, row hover surface #22262F, dividers #2A2E37.
- Colour means "which journal": soft signature colours in sentence case (Nature amber #E0A458, Science
  blue #7FB2E5, Cell green #8FCB9B, PubMed teal #7FCFC9, bioRxiv rose #D99A8C). Topic, people, open
  access and type tags are neutral; your labels stay green; warnings stay red.
- Row actions grouped on the right (bookmark/?/✕ or DOI/reading list/✕, status, email; DOI opens
  https://doi.org/<DOI>, or the publisher page without one), 40% opacity until
  the row is hovered; an active action keeps full strength and colour (amber bookmark, blue ?, red list).

## Content types
- Science: from its feed label — Research Article/Report → research; (Analytical) Review → review;
  In Depth/Feature/News → news; everything else (Perspective, Letter, Editorial, Policy Forum, Books…) → other.
- Cell: Article/Resource → research; Review → review; Preview/Perspective/etc. → other; Corrections dropped.
- Every item is classified as News, Research article, Review or Other. Nature's DOI pattern decides
  research (s41586-…) vs magazine (d41586-…); the Springer article type decides the rest, with
  OpenAlex's coarse type (free, no key) as a fallback.
- News = News, News Feature, News Explainer. Other = editorials, comments, correspondence, News & Views,
  Research Highlights, Perspectives, book reviews, career features, etc.
- Widget: everything the week's issues print outside their research sections — news, and the
  non-research rest (Nature's Opinion, Books & Arts, Work and News & Views; Science's Editorial,
  Policy Forum, Books et al., Working Life; Cell's Previews and Commentaries). Research articles and
  reviews are left out, and so is "other" from the topic sources (PubMed's errata and editorials,
  preprints), which are searches rather than an issue.
- Widget journals: Settings -> Widget lists the journals ticked in the Data tab; only the ones ticked
  there reach the widget. Default: Nature and Science (the two with a newsroom). Letter replies
  ("Reply to Sonmez: ...") are left out wherever they come from.
- Widget filters: none. The field filters (Settings → Filters) and the widget's own topic selection
  don't apply; only items dismissed by hand are left out. The selection still decides whether PubMed,
  bioRxiv, arXiv and People add anything of their own.
- App list: toggle bar at the top — News, Research articles, Reviews and Other, all on by default;
  the list is sectioned by type.

## Refreshing
- Fixed weekly schedule (App/UpdateSchedule.swift): Nature and Cell Wednesday 12:00 and 18:00;
  Science Thursday 12:00 and 18:00; PubMed, bioRxiv and People Sunday 09:00. At launch and every
  15 minutes the app fetches only sources whose latest slot is newer than their last successful fetch
  (lastFetch.<source> in UserDefaults), so opening the app normally goes online for nothing. A failed
  source is retried at most hourly. The Refresh button re-checks the journals now (plus anything due).
- PubMed and bioRxiv cover exactly last week, Sunday to Saturday (PubMed mindate/maxdate on edat;
  Europe PMC FIRST_PDATE range), and replace the previous week's list.
- People is never replaced: each Sunday only papers added since the last People check (minus 2 days of
  overlap) are fetched and merged in. The full People range is fetched when the list is empty or
  people / People settings change. The settings a full fetch was made for are remembered
  ("peopleFetchedFor"); if they differ at launch or on any refresh (e.g. a fetch was interrupted),
  the full range is fetched again. A newer People search wins over an older one still running.
  In the desktop app the Weekly page is titled "Weekly Papers" (21 px; "Weekly" in bold italic Charter, "Papers" in the regular system font), with no subtitle; the sidebar has each journal's issue and date.
  People's subtitle shows "updating…" while a search runs.

## Widget
- Shows news items only (research articles, reviews and other types are left out).
- Looks like an app row: journal name (sentence case), neutral type pill, date on the right, title in
  Charter; the first line (journal, type pill, date) in red, title and footer in the primary text colour (white in dark mode), summary in the app's abstract grey (#A6ACB8 dark / #4A505C light); standard system background with a
  4 pt black border (the earlier background picture was removed).
- Card: journal name and article type small at top, title, summary; ‹ › arrows; "n/N" counter.
- Auto-advances every 15 min – 2 h (setting); clicking opens the paper in the app.
- Summary: the publisher's abstract or an Apple Intelligence summary (on-device, from the abstract, marked ✦).
- The Electron app on a Mac contains the same widgets, with their own storage (`desktop/PLAN.md`, item 25).

## Reader (in-app)
- Research papers: PDFKit viewer with last-page memory. Paywalled papers show the institution
  sign-in in a web view and open as a PDF once access is granted.
- News: Nature's own PDF (same `<id>.pdf` address), which needs a Nature account or institutional
  sign-in; the sign-in page is shown and the PDF opens once it arrives. Download saves that PDF.
- Toolbar: **Download** / disabled **Downloaded**, **Open in browser**. Saving a copy of the PDF to
  another folder is File ▸ Save As (⇧⌘S), which acts on the reader in front.

## My reading list
- Unread rows show your summary (if any) and the first 3 lines of the abstract (click for all).
- Sidebar section below Collections ("My reading list", badge = unread). Collections rows get a list
  button (text.badge.plus → red text.badge.checkmark) to add/remove a paper.
- Page: "To read" (drag to reorder) and "Read" (dimmed, struck through; "Clear read"). Each row: tick
  circle on the left, title (opens the reader = the saved PDF), journal · date, "No PDF yet" if none,
  status icon, ✕ to take it off (stays in Collections). Right-click: Open, Move to Top, Mark as
  Read/Unread, Show in Finder, Remove. Ticking moves a paper to Read; unticking to the end of To read.
- Stored as reading-list.json in the App Group container (Shared/ReadingList.swift: id, title, journal,
  date, read, added) so the widget can read and tick it; the app re-reads it when it becomes active.
  Removing a paper from Collections also removes it from the list.
- Rows show the paper's labels (green tags) and a "+ Label" chip (same picker as Collections). Toolbar
  Label menu: All papers or one label, listing only labels that at least one paper on the list carries (remembered; resets to All papers when its last paper leaves); dragging to reorder only works on All papers.
- Labels are copied into each reading-list item and the label list into labels.json in the App Group
  (whenever Collections or the list changes, and at launch), for the widget.
- Widget configuration (Edit Widget → Label): empty = the whole list, or one label: the top 5 unread
  papers with that label, the header shows the label name (tag icon) and the count is for that label.
- Widget "My Reading List" (second widget in the bundle; small/medium/large), Reminders-style: red
  header with the unread count, top 5 unread (3 on small) with a tick circle (AppIntent marks it read,
  it drops off) and the title as a link that opens the paper in the app; "+N more". Clicking anywhere
  else (header, footer, empty space; the whole small widget) opens the app on My reading list
  (weeklypapers://reading-list).

## Citations
- Every paper in Collections has a citation record on disk: <Weekly Papers folder>/Citations/
  citations.json, as CSL-JSON (importable into Zotero as is). Filled from the DOI at doi.org (CSL-JSON
  from Crossref/DataCite: authors, journal, volume, issue, pages, dates; only the DOI is sent), topped
  up with the app's PMID, PMCID, abstract and link; papers without a DOI (or whose lookup failed, tried
  again after a week) get a record from the app's own data (hand-added reports → report/thesis/chapter
  types, arXiv/bioRxiv → preprints). Kept in step with Collections: synced at launch and a couple of
  seconds after any change (added papers looked up, removed ones dropped), one lookup at a time.
- “ button after a paper's title (after the folder icon, every list): copies that paper's citation
  in the default style (a single entry: no number, no trailing new line; styles as rich text + plain
  text). Looks the DOI up first if needed (stored if the paper is in Collections). Turns into a green
  ✓ for 1.5 s.
- Menu bar "Citations" (between View and Window): Copy Citations As: Nature (default), Cell, Science,
  APA, NLM, RIS, BibTeX (remembered).
- Collections toolbar: Export Citations… opens a sheet: the papers shown with the current filters or
  all of Collections, each with a checkbox (all ticked; Select All / None); format: RIS (EndNote,
  Zotero, Mendeley…), BibTeX (keys like bezwada2024mitochondrial), CSL-JSON, or a reference list in
  Nature, Cell, Science, APA 7 or NLM (PubMed/Vancouver) style. Save… (starts in Citations/; styles as
  .rtf with italic journals and bold volumes where the style has them) or Copy (styles as rich text +
  plain text). Numbered styles (Nature, Science, NLM) keep the list order; Cell and APA are
  alphabetical with a hanging indent. Author limits: Nature/Science 5, Cell 10, NLM 6, APA 20.

## Email a paper
- Envelope icon after the title (Weekly, People, Collections) and "Email…" in the right-click menu.
  Opens a draft in the default mail app via NSSharingService(.composeEmail): subject = title; body =
  title, journal · date, https://doi.org/DOI; the PDF attached only for open-access papers (CC licence) when the app has one (Papers/,
  else tmp/); paywalled papers and news get the link only, per publisher terms ("email a link").
  Nothing is sent automatically. Hidden when no mail service is available; a mail app that can't take
  attachments gets the text only.

## PDF markups (reader)
- Select text, then Highlight (⌃⌘H), Underline (⌃⌘U) or Comment (⌃⌘M) from the toolbar or the
  right-click menu.
  Highlight and Underline also work the other way round: click the button with nothing selected and it
  stays on (shown pressed; no banner), so every selection is marked on mouse-up, until clicked again
  or Esc.
- Erase (⌃⌘E), same two ways: with text selected, removes the marks under it; with nothing selected,
  stays on, and clicking a mark (or selecting over marks) removes them.
- Undo / Redo (toolbar Undo, ⌘Z, ⇧⌘Z, Edit menu) for highlight, underline, comment, edit and erase,
  via the window's undo manager; undoing also updates the saved PDF. A colour menu (yellow, green, blue, pink, purple; remembered) sets the colour.
- Comment = a highlight whose first line carries the comment text (so PDFKit/Preview draw one comment
  icon, at the start); shows on hover and in Preview/Acrobat/Zotero. Comments saved on every line by
  the first version are fixed up when the PDF is opened.
- Comments pane (Word-style, right of the PDF in a split view; toolbar "Comments (n)" shows/hides it,
  remembered; drag the divider to resize): one card per comment, placed at the height of its text and
  moving with scroll/zoom/resize; overlapping cards are pushed down. Hover a card for Edit / Delete;
  double-click to edit. Right-click a mark to Edit Comment… or Remove it.
- All marks panel (toolbar toggle, right-side inspector): every highlight, underline and comment in the
  PDF with page, quoted text and comment; click to jump; ⋯ to edit or remove. Also lists notes made
  in other apps.
- Stored as standard PDF annotations inside the PDF file itself (one per line, grouped by the name
  "wp-<id>-<n>"). Written ~1.5 s after each change, before Save file / File ▸ Save As, and when the
  reader closes. The PDF is loaded from memory so the file can be safely replaced.
- Markups go into whichever copy is open (Papers/, tmp/ or a Cell full issue). Save file copies the
  tmp copy with its markups, and the reader then switches to the saved copy. tmp copies (and their
  markups) are still deleted after 30 days, so save papers you annotate.

## PDF zoom (reader)
- MarkupPDFView handles zoom itself (with autoScales on, the SwiftUI layout kept refitting the page):
  trackpad pinch, ⌘-scroll, two-finger double-tap (zoom / back to fit), and toolbar − / % / + with
  ⌘−, ⌘+ (⌘=) and ⌘0 (Fit). Zoom range 25–600%; any zoom turns auto-fit off, Fit turns it back on.

## Notes (sidebar)
- Sidebar "Notes" (badge = number of .md files in Notes/) opens App/Views/NotesListView.swift: a list
  (left, about a third of the width by default; drag the divider, 20–60%, remembered as notesListFraction) of every .md directly in Notes/, newest modification first, and the chosen note's
  editor (right). Rows: paper title (else the YAML `title:`, else the file name), journal, date, last
  edited, and "My summary" or the first lines of the body. A note matches its paper by file name
  (the PDF's suggested name) among Collections, Come back later, issues, PubMed, bioRxiv and People.
- Each row with a paper has a small "PDF" button at the right of its title (opens the reader window).
  Matched notes open in NotesPane (as in the reader, without PDF quote);
  unmatched ones ("No paper") in a plain editor with the same modes and themes. The selection is
  remembered; the toolbar search filters by title and note text. Context menu: Open Paper, Show in
  Finder, Open in Obsidian, Move to Trash (confirmed).
- Filter at the top of the list (remembered, notesFilter): All / Linked / Standalone. Linked = a paper
  in the app matches, or the note has a pdf/doi property ("Paper not in app" when no paper matches);
  standalone = everything else (tag "Standalone"; no "My summary" handling, the snippet is the body).
  Standalone filter only: a "New standalone note" row (title sheet → Notes/<clean title>.md, numbered
  if taken, with title/created/tags properties and "# title") and a Collections panel in the bottom half
  of the list column (notesShowCollections; search; label chips, any of the chosen; clicking a paper opens the reader with this note set as the paper's standalone
  note and the notes pane on, + = a NoteInsertRequest handed to the open editor, which splices the paper reference into its text at the cursor).
  Rename… (context menu, standalone only): sets the title property and the first "# " heading if it was
  the old title, renames the file (numbered if taken), and repoints NotesTargets / lastStandaloneNote.
  Standalone editor (App/Views/StandaloneNotes.swift): Source/Live/Reading, theme, paper button
  ("- **Surname et al. year, Journal**: Title ([doi](…))" at the cursor; in the reader "Add this paper"
  first), + Picture/Table, Export as PDF, Finder, Obsidian; in the reader also quote ("> text" /
  "> — Surname et al. year, Journal, p. N") and detach/dock. NoteSync like paper notes.
- Reader notes pane (ReaderNotesPane, also in the detached window): "This paper / Standalone" switch.
  Standalone opens the last used standalone note, else a chooser (list + New Standalone Note…); a menu
  next to the switch changes it. Per paper, for this launch (NotesTargets).
- Same note open in several editors (reader pane, detached window, Notes page): each save posts
  NoteSync.didSave (file, text, editor id); the other editors take the text unless they have unsaved
  typing of their own (which saves ~0.7 s later and is sent back), keeping cursor and scroll. Edits made
  outside the app are picked up when the app becomes active, if the editor has no unsaved typing.

## Paper notes (reader)
- View (toolbar, remembered): Page = single page continuous (fit the page); Column = single column
  continuous: one text column fills the main pane, starting with the left column of the page you're
  on. Columns are found per page from the text lines (gutters = x positions almost no narrow line
  crosses; 2–4 columns; otherwise the page's text width, e.g. mixed first pages). One toolbar button
  switches between them, drawn as a page with two columns (both filled = page view, left only =
  column view); ⌘0 or the zoom label ("Column") refits the column; resizing the pane refits it
  unless you zoomed by hand. The button acts on the pane last used, and an extra pane opens in the
  mode the reader is in.
- Toolbar "Notes" (⇧⌘N, remembered) adds the Markdown note as a pane beside the PDF.
- Note editor headers (paper and standalone): hovering a button shows what it does at once, in the
  header in place of the title and modes (HoverHints / .hoverHint), plus the usual tooltip.
- Panes (App/Views/PaneLayout.swift): the reader shows one to three panes: the PDF (with its
  comments pane), extra PDF panes ("Add PDF Pane" in the toolbar: the same document, so highlights
  show in all of them, each with its own page and zoom, opening at the main pane's page; hovering
  shows two corner buttons: pop out and ✕ to close) and the notes. Three at most; turning on Notes with three PDF panes closes the
  last copy. Toolbar layout menu (shown with two or more panes; its icon is the current layout):
  two panes: side by side, top and bottom; three panes: one left + two stacked right, two stacked
  left + one right, two side by side + one below, one on top + two below, three columns, three rows
  (remembered separately for two and three panes). "Rotate Panes" moves each pane to the next place.
  Dividers sit in an 8 pt gutter between panes (no pane under them, so the resize pointer stays put),
  with a grip that lights up on hover; drags are measured in the pane area, so they're steady, and the
  resize pointer is held for the whole drag.
  Drag a divider to resize (remembered per layout), double-click it to reset. Panes are placed by
  frame only, so switching layouts never rebuilds a PDF (keeps page and zoom). The first two-pane
  layout follows the old notes right/bottom choice.
  Reader windows open 1200 pt wide.
- Pop out a PDF copy (App/Views/PDFPopOut.swift, Mac only): the corner button moves the copy to its own
  window at the same place, zoom and view mode (on another display if there is one, else beside the
  reader), which frees its pane. Same document and markup as the reader, with highlight, underline, erase,
  comment, page/column and zoom in its toolbar; the tools act on whichever window is in front. Any number
  can be open. They close with the reader window (markup saves through it) and aren't restored at launch.
- Detach (arrow.up.right.square button in the Notes header) moves the note into its own "Notes" window
  (App/Views/DetachedNotes.swift), placed on another display when there is one, otherwise beside the
  reader; the reader shows the PDF full width meanwhile. Put it back by dragging that window onto the
  paper's reader window (a "Release to put the notes back" outline shows while over it; only drags that
  start outside the reader count), with the arrow.down.left.square button, by closing the window, or by turning
  Notes off in the reader. The detached editor saves before the reader's editor takes over. The quote
  button keeps working while the reader is open.
- One note per paper: <Save to folder>/Notes/<same name as the PDF>.md, next to Papers/ and Collections/.
- New notes start with "## My summary" (a few lines of your own about the paper) and "## Notes" under
  the title. Whatever is under a Summary / My summary heading (any level, up to the next heading) is
  shown in Collections and My reading list above the abstract: no label,
  13.5 pt text a little darker than the abstract, behind a thin rose bar (C8456C / F0849F) on a faint rose tint; 4 lines (3 in the reading
  list), click for all. Cached per note; refreshed on save and when the app becomes active (Obsidian).
  A new note starts with YAML properties (title, authors, journal, date, doi, pmid, url,
  pdf: "[[Papers/<file>.pdf]]", tags: paper) and a "# Title" heading. The file is only created on the
  first real edit, so opening papers doesn't leave empty notes.
- Modes (Notes header, remembered): Source (plain monospaced Markdown), Live (default; Obsidian-style
  live preview in an NSTextView, App/Views/NotesEditor.swift: headings sized (H1/H2 in Charter), bold,
  italic, strike, ==highlight==, `code`, code blocks, quotes, accent list bullets, task boxes (click
  to tick; ticked items struck through), [[wiki]] and [links](url); the #, **, ` and link markers are
  hidden except on the line with the cursor), and Reading (rendered view).
- Live mode folds the properties block: unless the cursor is in it, only short properties (journal,
  date, doi, pmid, custom ones) show as small "key value" lines without quotes; title, authors, url,
  pdf, tags and the --- lines fold to zero height. Clicking a property line shows the full YAML. Notes
  open with the cursor at the end. The file itself is unchanged.
- Pictures: paste a screenshot or copied image, drop picture files on the note, or "+" → Picture….
  They're saved in Notes/attachments/ (pasted ones as "Pasted image yyyyMMddHHmmss.png", Obsidian's
  naming) and embedded as ![[name.png]] on a line of their own (![[name.png|400]] sets the width;
  ![](path) works too). Live mode draws the picture in place of that line (NotesLayoutManager); with
  the cursor on the line the Markdown shows instead. Reading mode and the PDF show them too. Looked up
  next to the note, in Notes/attachments/ and in the folder above Notes. Web pictures aren't fetched.
- Tables: "+" → Table inserts a 3-column Markdown table at the cursor. Live mode shows a real grid
  (TextKit text table drawn as a picture) while the cursor is elsewhere; on the table the Markdown
  shows, monospaced, pipes faint, header bold. Reading mode and the PDF show a grid.
- PDF (square.and.arrow.up menu in the Notes header), App/NotesPDF.swift: white pages the size of the
  paper's pages (or the default paper size), the paper's authors/journal/date/DOI in small grey, then
  the note with headings, lists, tasks, quotes (rose bar), code, rules, pictures and tables; footer
  "Weekly Papers notes · title · page n of N".
  - Export as PDF…: save panel, starts in the Notes folder.
  - Add Notes to Paper: the pages go at the end of the paper's PDF. Pages whose footer contains
    "Weekly Papers notes" at the end of the PDF are removed first, so adding again after editing
    replaces them (no second copy). Uses the open reader's PDF (shows at once, saved by its normal
    markup saving), otherwise the PDF on disk. Remove Notes from Paper takes them out. Highlights made
    on old notes pages go with them.
  - The .md note is never changed by either and is what the notes pane opens next time.
- Day / night theme for the notes pane only (sun/moon button, remembered; follows the system until
  first switched): day = soft neutral grey #F2F3F5 with slate text #2B2F36 (lower glare than white, no yellow tint), night = #1E1F22 with light text, purple accent.
- Saves 0.7 s after typing stops and when the window closes. Edits made in
  Obsidian are picked up when the app becomes active again (unless there are unsaved edits here).
- Quote button: adds the text selected in the PDF as "> quote (p. N)".
- Preview renders properties (compact box), headings, bullet/numbered/task lists, quotes, code blocks,
  rules and inline Markdown; [[wiki links]] show as their name.
- Folder button shows the note in Finder; "Open in Obsidian" (only if Obsidian is installed) uses
  obsidian://open?path=… (the button shows Obsidian's own app icon), which works when the Notes folder is inside an Obsidian vault (e.g. open
  the "Weekly Papers" folder as a vault so the pdf link resolves too).

## Guide and quick start (App/Guide.swift, App/Views/GuideViews.swift)
- Onboarding (App/Views/Onboarding.swift) on first launch (quickStartShown) and from Help → Weekly
  Papers Quick Start: four pages with page dots, Back / Continue (animated slide). Welcome (app icon,
  three feature tiles), Folder (Choose Folder…, required before Continue; sync hint), Follow (Nature /
  Science / Cell cards bound to enabledJournals; topic chips with ✕ and an "Add a topic" field that adds
  TopicGroup(name: text, keywords: text)), Ready (three how-to tiles: bookmark, read, ? tours; optional
  extras opening Settings → Data / Downloads / People / Widget). Skip on page 1 only once a folder exists;
  the sheet can't be dismissed without a folder.
- Page tours (App/Views/Tour.swift): a ? toolbar button (TourButton) starts the page's Tour (steps of
  anchor id, title, text, symbol; skipIfMissing drops steps with nothing to point at). Views mark targets
  with `.tourAnchor(id)` (an NSView probe registered in TourAnchors, never hit-testable); the target's
  screen rect is converted into a transparent borderless child window over the app window, which dims
  everything with an even-odd cut-out around the target, outlines it, and shows a card (step n of m, End
  Tour/Esc, Back, Next/Return, Done) beside narrow targets, else below, else above, else centred. The
  overlay follows the window's move/resize and ends when it closes. Tours (`Tours`): weekly (also each
  journal, PubMed and bioRxiv page), people, collections (`Tours.forList` picks for PaperListView),
  readingList, notes, imports. Each starts at its sidebar item ("sidebar.<page>") and ends at its own ?.
  Shared list anchors: "list.types", "list.topics", "list.people", "list.labels", "list.row" and
  "list.actions" (first shown row, via the `tourRowID` environment), "toolbar.refresh"; page anchors
  "collections.citations", "reading.row"/"reading.filter", "notes.filter"/"notes.list"/"notes.editor",
  "imports.form"/"imports.pdfs"/"imports.manual"/"imports.results".
- Settings → Guide tab (also Help → Weekly Papers Guide, ⌘?): topic list (Getting started, Weekly,
  People, Collections, Labels, Saving & downloads, Reading & notes, My reading list, Imports,
  Citations, Widgets), each with an intro and short bullet sections. The chosen tab and topic are
  remembered (settingsTab, guideTopic).

## Settings
- **Data:** Springer Nature API key (save + test), link to get one.
- **Downloads:** automatic download of open-access papers, or nothing automatic. Paywalled papers
  are only ever downloaded when the user clicks Download (no bulk option).
  Which papers: everything this week, or any combination of topics. Folder: asked for on first launch (quick start step 1, required to continue; a "Choose a folder" sheet at launch while none is chosen). Until then the app works in a private folder in its container (Application Support/Working folder), never in Downloads; choosing a folder moves that content into it without overwriting. "Save file" asks for the folder first if none is chosen. Users of older versions with content in ~/Downloads/Weekly Papers (anything besides tmp/) keep using it.
  Backup (App/Backup.swift): `<folder>/.weeklypapers/backup.plist` holds allowlisted settings, collection.json,
  triage.json, reading-list.json and labels.json (not the folder bookmark, lastRefresh, Keychain items or the
  cache). Written 3 s after any change (settings via UserDefaults.didChangeNotification, Collections, triage,
  reading list), on launch and on becoming active; skipped when unchanged. This install's last write time is
  in Application Support/backup-written. Choosing a folder whose backup is newer than that (by > 60 s, or
  when this install never wrote one) asks "Resume from this folder?": Resume applies it and relaunches the
  app; Start Fresh keeps the old one as previous-backup.plist.
  Optional library proxy prefix, with a University picker that fills in known prefixes of US and Canadian research universities (grouped by country) (App/KnownProxies.swift, each from the library's own documentation; Other = type it); sign-in window (Nature's institution finder or the proxy). Passwords never stored.
  The built-in browser's cookies (school session) are saved to the Keychain when they change and
  restored at launch, so the sign-in survives restarts; discarded after 30 days. Settings shows when
  the session was saved and has a "Forget school session" button.
- **Filters:** field tick boxes (a paper is skipped only if all its fields are unticked); skipped
  papers dimmed or hidden; topic groups (comma-separated keywords, trailing * wildcard).
- **Widget:** which papers (multi-select), rotation interval, summary source.

In the Electron app, Settings is a window of its own that looks like the Swift app's: the same ten tabs in the same order, with the same
sections, wording, sizes and colours (`desktop/src/renderer/settings.css`, measured from the Swift app). Don't change how those look. A setting
only this app has goes into a tab of its own after Guide: **Browser** (links and the extension) and **Backup** (going back to an earlier one).

## Updates (Electron app)

- Looks at the project's latest GitHub release when it starts and every 4 hours, and downloads a newer version in the background. Nothing about
  the user is sent. Without a connection, or when the release has nothing for this system, it says nothing.
- When the update is ready, a blue "Restart to update" button is above Settings in the sidebar. Otherwise it's installed on quitting (for a Linux
  `.deb`, only with the button, as it asks for the password).
- Check for Updates… (app menu; File on Windows and Linux) always answers: up to date, being downloaded, ready, or couldn't check.
- Only released apps update themselves, not `npm run dev` or `npm run package:local`.

## Status
- Built in `WeeklyPapers/` (hand-written Xcode project, app + widget, macOS 26+).
- Refreshes only while the app is open; no login item yet.
- Not yet tested with a real Springer Nature key or a real institutional sign-in.

## Save to folder layout (files / tmp)
- `<Save to>/Papers/` — papers saved with **Save file** (reader toolbar or list menu). Kept.
- `<Save to>/Collections/<Label>/` — label folders with Finder aliases to PDFs in Papers/. Nothing else.
- `<Save to>/Papers/<PDF name without .pdf>_Supplementary/` — supplementary files for that paper, any
  types (App/Supplementary.swift). Added by dropping files on a paper row, the row menu's "Add
  Supplementary Files…" (NSOpenPanel, files and folders, several), or by hand in Finder. Files are copied,
  never overwriting (" 2", " 3"…); adding makes the paper collected. `Library.supplements` caches each
  folder's top-level items (by name), refreshed at launch, on folder change and when the app becomes
  active. Under the authors a "Supplementary" link (paperclip, accent colour): exactly one item and it's a
  PDF → that's the primary supplementary file, opened in the "supplement" window, which is the full
  ReaderView (`ReaderView(paperID:, supplementPath:)`, WindowGroup value `SupplementTarget{paperID, path}`):
  same markup tools, comments, marks list, page/column view, zoom, extra PDF panes and notes; lastPage keyed
  "supp:<path>". Its notes pane is the paper's own note (or a standalone one), so writing there adds to the
  same file as the paper's reader (kept in step by NoteSync). Quotes from it say "Suppl. p. N" (or
  "Suppl. <file> p. N" when the paper has several supplementary PDFs; `PDFMarkup.supplementLabel`). It
  doesn't register with NotesDocking and can't detach its notes (`notesCanDetach` = false); the toolbar
  drops Save/Collect and adds "Main paper"; one other item → its default app; several → a popover
  listing them (icon, name, kind · size), PDFs to the app viewer, folders to Finder, others to their
  default app, plus Add Files… / Show in Finder. Removing from Collections trashes the folder. Export
  everything copies the folders into the ZIP's Papers/.
  The reader's toolbar has a paperclip "Supplementary" button (after Save): opens the primary PDF, a
  chooser for several files, or with none yet an Add panel; right-click for Add / Show in Finder.
- Dropping files on a paper row (App/PaperDrop.swift, `Library.handleDrop`): files already in Papers/
  for that paper are ignored; the rest are first copied to a private temp folder (they may not stay
  readable after the drop). One PDF, no main PDF yet, and `looksLikeMain` (DOI or ≥80% of title words on
  its first 2 pages; nil = no text, treated as yes) → saved as the main PDF (`saveMainPDF`: Papers/<name>,
  `didSave`, collected). One file with the main PDF saved → supplementary. Anything else (several files, a
  lone non-PDF, or a lone PDF that doesn't match the paper) → `DroppedFilesSheet`: each file with a
  keep checkbox and, while there's no main PDF, "Make Main Text" on PDFs (pre-selected when a PDF matches
  and several were dropped; never automatic otherwise). With no main chosen and no main saved, it warns
  that the files are kept as supplementary only and the button reads "Save as Supplementary Only". Such
  papers show "No main PDF saved" next to the Supplementary link; dropping the PDF later makes it the main
  text (the folder name already matches the main PDF's name).
- Sync between Macs (App/SyncMerge.swift, App/FolderSync.swift, Settings → Sync, guide topic "sync",
  user doc SYNC.md). Per-Mac switch `syncEnabled` (UserDefaults, not backed up or synced). State is
  flattened to keys (`syncSnapshot`): "c|id" collected paper + added date, "x|id" ✕ removal date, "l|label",
  "m|label|id", "tl|id" later paper, "td|id" dismissed, "tr|id" restored, "r|id" reading item (labels
  dropped) + position, "s|key" each AppBackup.defaultsKeys setting ("j:" JSON data, "s:", "b:", "n:").
  Each key has {v (nil = deleted), t (unix time), d (device id)}; newest wins, ties by device id. The
  ledger (App Support/sync-ledger.json, tied to the folder path) is stamped from the snapshot on each
  sync: changed keys get now, vanished keys become deletions. Values present before a Mac first syncs get
  t = 0 (first Mac) or -1 (joining Mac, so the existing Macs win). Each Mac writes its whole ledger to
  <folder>/.weeklypapers/sync/<syncDeviceID>.json (coordinated write, background queue) and reads the
  others (coordinated read, cached by modification date). Incoming changes are applied group by group
  (collection / triage / reading list / settings → `AppSettings.reloadSyncedValues`) and saved with the
  normal store functions; the applied values are then re-read so the app's own spelling isn't seen as a
  new change. JSON settings compare with sorted keys and sorted lists of plain values (Swift Sets encode
  in a random order). Triggers: launch, `scheduleBackup` (every store and settings change, app
  activation) debounced 3 s, and a 15 s poll of the peers' modification dates. While on, tmp/ moves to
  the app's Caches/tmp (contents moved both ways when toggled). Choosing a folder that has other Macs'
  sync files skips the backup restore prompt and offers "Turn On Sync" instead. Settings → Sync shows the
  folder's service (iCloud Drive / ~/Library/CloudStorage provider / Dropbox, else a warning), this Mac,
  the other Macs with their last change, Forget (trashes a peer's file) and write errors.
- Folder names over time: v1 files/ (PDFs + label folders); v2 saved/ (PDFs) + Papers/ (labels, was
  files/); v3 (current) Papers/ (PDFs) + Collections/ (labels). At launch and when a folder is chosen
  (also on the private working folder before its contents move), `migrateFolderLayout` moves an old
  label folder (Papers/ without PDFs, or files/) into Collections/, then saved/ into Papers/, merging
  without overwriting. It drops the label aliases (refreshLabels remakes them into Papers/) and
  rewrites note links `[[saved/…]]` → `[[Papers/…]]`. `.weeklypapers/layout` = "3" marks it done, so
  a current Papers/ with no PDFs yet is never taken for an old label folder.
- Saved file names: Named
  `LastName_year_journal_First-title-words.pdf` (first author's surname, online year, journal name,
  title words joined with "-" up to 60 characters; ASCII only; "Anon" when there's no author).
- `<Save to>/tmp/<date — Journal Vol N Issue M>/` — PDFs fetched for reading: Nature open-access
  auto-downloads, papers opened in the reader, Science/Cell PDFs picked up from the browser.
- `<Save to>/tmp/Full issues/` — Cell full issues (moved from Application Support on first launch).
- Everything in tmp is deleted 30 days after it arrives. Reader button: **Save file** → disabled **Saved**.
  Sidebar "Downloaded" is now "Saved" (what's in files/).

## PubMed in topic views
- For each topic (unless its PubMed checkbox is off, or PubMed is off in Settings → PubMed): PubMed
  search for the topic's keywords in title/abstract (`term[tiab]`, wildcards and phrases kept), limited
  to the chosen journals (`"Abbrev"[ta]`), added last week, Sunday to Saturday (`mindate`/`maxdate`, `datetype=edat`), via
  POST to esearch. Details from Europe PMC (`EXT_ID:… AND SRC:MED`, resultType=core), 50 per request.
- 81 journals (Nature/Science/Cell Press families, Lancet family, JBC, JMB, Biochemistry, EMBO, PNAS,
  NEJM, JAMA, BMJ, JACS, …), all verified against PubMed, all on by default incl. the high-volume ones;
  J Pediatr deliberately excluded. Users can switch journals off and add any by NLM abbreviation.
- PubMed papers: journal = .pubmed with the NLM journal name shown; types from PubMed publication types
  (Review → review, News → news, editorial/comment/letter → other, errata/retractions dropped).
  Deduped against this week's Nature/Science/Cell papers by DOI. Shown only under topics (and Saved);
  in the widget only when the widget shows specific topics. Clicking a PubMed paper opens its DOI (https://doi.org/…,
  through the library proxy if set; the PubMed page if there's no DOI) in the regular browser, i.e.
  the journal's own page with the published version; the user downloads the PDF there. The Downloads watch (5 minutes) picks the PDF up by
  PMCID, DOI suffix or PMID in its file name, or offers the newest PDF. (Europe PMC's render link
  was dropped: it served author manuscripts rather than the journal version, and sometimes failed.)
- This week's volume with all journals: mitochondria ~35, copper ~15.

## People
- Settings → People: add a researcher (surname + first name or initials, optional affiliation word).
  "Find ORCID" searches the public ORCID registry (expanded-search, no key); one match is selected
  automatically, otherwise the user picks by institution or chooses "match by name only".
- People without an ORCID iD: PubMed query per person over the People range, any journal (option: chosen
  journals only): `Last, First*[fau]` (wildcard covers middle initials) or `"Last INITIALS"[au]`, AND
  `"aff"[ad]` if given. Details from Europe PMC with structured authors (first/last/initials/ORCID).
  Every result is verified locally: surname equal (accents/case ignored) and first name equal (or
  initial prefix when the paper only has an initial), or initials prefix.
- People with an ORCID iD: Settings → People → "Find their papers with":
  - **Europe PMC** (default): `AUTHORID:"iD" AND (SRC:MED OR SRC:PPR)` with `FIRST_PDATE` ≥ range start
    (weekly check: `FIRST_IDATE` in the window since the last check). Covers the iD printed on the paper
    and papers claimed on the person's ORCID record. PubMed records and preprints, paged by cursorMark.
  - **Europe PMC + OpenAlex**: also the person's OpenAlex author profile (`/authors/orcid:iD`, accepted
    only if the returned profile carries the same iD), works of type article/review/letter/preprint
    published since the range start (weekly check: 120 days before the window). PMIDs → Europe PMC
    details, DOI-only works → Europe PMC by DOI; works Europe PMC doesn't have are skipped. Finds
    middle-author papers without the iD; slower. If OpenAlex fails, Europe PMC results are kept and
    People shows a note.
  - The keys ("pmid:…", "doi:…") each person's search returned are stored (`peopleLinks`, in the cache);
    a paper is theirs if an author carries their iD or its key is in their set. This also matches this
    week's Nature/Science/Cell papers by DOI. No name search is done for them.
  - "Chosen journals only" filters these by the journal's NLM abbreviation (drops preprints).
- One combined "People" entry in the sidebar (no per-person breakdown); rows get a purple tag with the
  matched person's name. Widget/download selections can include "People you follow".
- People page filter bar: one purple chip per followed person with their paper count. Tick one or more
  to show only papers by those people (any of them); "Show all" clears it. The choice is kept while
  moving between pages; removed people drop out of it. "Edit people" opens Settings.

## Sidebar: Weekly, Collections, Saved
- **Weekly** (expandable): every enabled journal's latest issue (a week; two for Cell) plus recent
  PubMed papers (topics 7 days, people 30 days). Sub-rows: Nature, Science, Cell, PubMed.
  Every Weekly list has a topic filter bar (cyan chip per topic, purple "People"; any chosen one
  matches; "Show all"; "Edit topics" opens Settings). The filter stays while switching rows.
  Each row has bookmark (add to Collections), ? and ✕ buttons, then the on-disk status slot.
  Topic/people/PubMed/open-access tags show here; the user's labels never do.
- **bioRxiv** (row under Weekly, after PubMed; shown when enabled and there are topics): preprints from
  the last 7 days whose title/abstract matches a topic, via Europe PMC's preprint index
  (`TITLE_ABS:(kw…) AND SRC:PPR AND PUBLISHER:"bioRxiv" AND FIRST_PDATE:[from TO to]`, up to 200 per
  topic), then re-checked with the app's own matcher. Also part of the Weekly list and the topic
  filters. Settings → Sources: "Add bioRxiv preprints for your topics" (on by default) and a bioRxiv
  checkbox per topic. Preprints: JournalID.biorxiv, id "biorxiv-<DOI suffix>", no PMID (duplicates by
  DOI), always open access, type Research. They open in the regular browser (bioRxiv has a bot check;
  never bypassed); the PDF is picked up from Downloads or dropped on the reader.
- **Collections** (expandable): papers marked with the bookmark, any week. Saving a paper adds it
  automatically. Rows show the user's labels (green).
- There is no separate Saved row. Collections' filter bar starts with a green "Saved" toggle (only
  papers with a PDF in Papers/; the row's tick shows this too), then the label toggles, then Export ZIP.
  Each Collections row has a "+ Label" chip (same size as the label tags) to tick labels or make one.
- **People** (own section below Collections, shown when someone is followed): their papers over the
  range in Settings → People (Everything / Last 3 months / Last year / Last 5 years / Last 10 years;
  default Everything; up to 1000 PubMed results per person). Rows have the bookmark, ? and ✕ buttons.
  Weekly and its PubMed row only include people's papers from the last 30 days.
- **Imports** (own section below People): PubMed search with Title, Author, Journal and PMID fields.
  Fields combine with AND: title words as word[ti] (PubMed's stopwords, such as "the" and "with",
  are left out: it doesn't index them, so asking for one finds nothing), author as typed + [au] ("Jared Rutter" or
  "Rutter J"), journal as "name"[jour] (full or abbreviated); title searches sort by relevance,
  others newest first; up to 100 results. PMIDs (comma/space separated) fetch just those papers.
  Details come from Europe PMC. Each result: journal, PMID, date, title (opens the reader), authors,
  and "Add to Collections" or "In Collections".
- Imports also searches **bioRxiv** (Europe PMC, `SRC:PPR AND PUBLISHER:"bioRxiv"`) in parallel with
  PubMed: title words as TITLE:w, author as AUTH:"…" (either name form), DOIs as DOI:"…"; skipped
  when a PMID is given or the journal isn't bioRxiv; up to 50, newest first unless a title is given.
  Shown in their own "bioRxiv preprints" section (Preprint tag); duplicates by DOI.
- **Import from PDFs** (Imports page): drop PDFs anywhere on the page or use "Import PDFs…". Each is
  copied to a temporary folder, then identified: DOI from the PDF metadata or first 2 pages (ones
  labelled "doi" first) → PMID → PubMed record (Europe PMC), accepted only if ≥80% of the PubMed
  title's words are on the first pages. Without a DOI, the PDF's own title field (if real) is searched
  on PubMed and must be a near-exact match. Otherwise rejected with the reason (scanned/no text, DOI not
  in PubMed or bioRxiv, title mismatch, nothing found). A DOI not in PubMed is tried as a bioRxiv preprint. Matched PDFs go into tmp/
  under the paper. "From your PDFs" section: Add to Collections (also saves the PDF to Papers/),
  Attach PDF (already collected without a PDF), In Collections (already saved), Add all (n), Clear.
- PMIDs and duplicates: Paper.pmid (PubMed papers also have it in their id). Collected papers without
  one get it looked up by DOI via Europe PMC (after each refresh and when added; too-new papers are
  retried next launch). Collections keeps PMID and DOI indexes; adding a paper that matches an
  existing one by id, PMID or DOI does nothing (it only fills in a missing PMID), and the bookmark,
  labels and remove act on the collected copy.
- Weekly, Collections and People are separate sidebar sections (spacing between them). Collections' icon is blue.
- Topics are no longer sidebar rows; they're Weekly filters and managed in Settings.

## Collections, Saved and labels
- Application Support/collection.json holds collected papers (with details), the label list and
  label → paper ids. First launch of this version migrates saved-papers.json and the label folders.
- Collections is listed most recently added first. collection.json keeps when each paper joined
  (`added`); papers from before this was kept are dated by when their PDF was saved (file creation
  date), otherwise their publication date. Ties fall back to publication date.
- **Remove from Saved**: PDF to the Trash, aliases deleted; the paper stays in Collections with labels.
- **Remove from Collections**: if the paper is saved, asks first, then also trashes the PDF.
- Saved PDFs live in `<Save to>/Papers/`. `<Save to>/Collections/` holds only label folders.
- Labels are manual, several per paper, on any collected paper (labelling adds to Collections). For
  saved papers each label is mirrored as `Collections/<Label>/` with Finder aliases (named like the PDF)
  to Papers/. Aliases, not symlinks (Google Drive rejects symlinks). The app is the source of truth:
  folders are rewritten from collection.json on refresh and when the app becomes active.
- Right-click a label chip: Rename…, Show in Finder, Export as ZIP…, Delete Label (removes the label
  from every paper; papers and PDFs stay).
- Label filter: with 2+ labels chosen, an Any / All switch appears (All = paper must carry every
  chosen label). Labels, Saved, type toggles and search all combine, so the list is a custom filter.
- Filter toggles (types, topics, labels, Saved) are chips: selected = coloured 2 pt outline, tinted
  fill, bold; unselected = thin grey outline, grey text.
- **Export ZIP → This list**: real copies of the saved PDFs of exactly the papers shown (all filters
  applied), named after the chosen labels. Papers without a saved PDF are left out and the app says
  how many. Label items show their PDF count, or "(no saved PDFs)" and are disabled (e.g. a label
  whose papers are collected but not saved). ZIPs carry no __MACOSX folder (ditto --norsrc --noextattr).
- **Export ZIP** (right end of the Saved label bar; also "Export as ZIP…" on a label's right-click menu):
  - One label → `<Label>.zip` containing `<Label>/` with real copies of its PDFs.
  - Everything → asks "Real PDFs in each label" or "Symlinks in each label". The ZIP holds
    `Papers/` (every PDF) and `Collections/<Label>/` with either copies or relative symlinks
    (`../../Papers/Name.pdf`), which survive zipping and work on Mac/Linux after unzipping.
  - Built in a temporary folder, zipped with `ditto -c -k --keepParent` (keeps symlinks), copied to
    the place chosen in a save panel, then shown in Finder.

## arXiv in Imports
- Imports searches PubMed, bioRxiv and arXiv together (App/ArXiv.swift: export.arxiv.org/api/query, one
  request per search, Atom parsed with XMLParser). Title words → ti: (common words like "is", "all" are
  dropped because arXiv's index ignores them and an AND with one matches nothing), author → au:"First
  Last", arXiv ids in the DOI field (2401.12345, arXiv:…, arxiv.org links, 10.48550/arXiv.…) → id_list.
  Up to 50 results, by relevance (title) or newest first. Skipped for a PMID search or a journal other
  than arXiv, and when the only input is a non-arXiv DOI.
- JournalID.arxiv: id "arxiv-<id>" (version dropped; "/" in old ids stored as "_"), DOI
  10.48550/arXiv.<id> (used for duplicate checks), abstract from the feed, type "Preprint · <category>",
  journal_ref shown as "Published as: …". Crimson accent. Section "arXiv preprints" in Imports.
- Opening an arXiv paper fetches https://arxiv.org/pdf/<id> directly (free; no library proxy), only
  when you open it. Marked not open access (arXiv's default licence), so Email sends the link.
- Dropped PDFs: after the DOI step (PubMed, then bioRxiv; arXiv DOIs skipped there), arXiv ids are
  read from the PDF ("arXiv:2401.12345v2 [cs.LG]" side stamp, arxiv.org links, 10.48550/arXiv.… — only
  clearly marked ids) or an arXiv-style file name ("2401.12345v2.pdf"), looked up on arXiv in one request,
  and accepted only if the title is on the first pages. Without an arXiv id, the PDF's metadata title is
  also tried on arXiv (near-identical titles only). Rejections now name arXiv too.

## Add manually (Imports)
- "Add manually…" on the Imports page opens a sheet (App/Views/ManualPaperSheet.swift): optional PDF
  (drop or choose; copied to the app's temp folder), Title (required), Authors (one per line or ";"),
  Date (2024 / 2024-03 / 2024-03-15; empty = today), Type (Technical report, Thesis, White paper,
  Working paper, Book chapter, Preprint, Review, Dataset, Presentation, Other), Source (institution /
  series), Link, DOI, Abstract. Empty fields are pre-filled from the PDF's metadata (title, author,
  creation year) and a DOI on its first pages.
- Creates a JournalID.manual paper: id "manual-<8 hex>", journalName = Source (or the type), feedType =
  type (shown as the type tag; "Review" files under reviews, everything else under research), slate
  accent, link stored in Paper.link. With a PDF it is saved into Papers/ (Saved straight away); without,
  it is just collected and the reader opens its link (or a Google Scholar search) in the browser.
- A DOI that matches something already collected attaches the PDF there instead ("Already in
  Collections" alert). Hand-added papers without a DOI are never treated as duplicates of each other
  (empty DOIs are skipped in the DOI index and PMID backfill).
- PDFs that can't be identified keep their staged copy and get an "Add manually…" button that opens the
  sheet pre-filled from that PDF; adding removes the row. Dismiss / Clear delete the staged copies.

## Label picker (type to label)
- "+ Label" on a row opens a popover (LabelPicker, App/Views/LabelViews.swift): a text field at the top,
  existing labels below with tick circles. Typing narrows the list; clicking a label ticks/unticks it.
  Return ticks the typed label if it exists (case-insensitive) or creates and ticks it if not; an
  "Add “…”" row does the same. It stays open for several labels; Esc / Done closes it.
- Collections filter bar: the Saved chip, then only the filters you've added, each a tinted chip with ✕
  (right-click a label chip: Rename, Show in Finder, Export ZIP, Delete). "+ Filter" opens a popover:
  a search field, "No label" (papers with no labels, with count), then every label with its count and
  a tick; click to add/remove (Return picks the only match). "No label" and label filters exclude each
  other. Any/All appears with 2+ labels; "Clear" resets. Labelling a paper while "No label" is on
  drops it from the list. (Labels are created from + Label on a paper; the bar no longer lists every
  label or has a New label button.)
- Context menus and the reader's Saved menu keep their label ticks; "Type a Label…" opens the picker
  in a sheet (replaces the old "New Label…" name alert).

## Dismiss (✕) and Come back later (?)
- One "Dismissed" pile at the bottom of every Weekly list: papers dismissed with ✕ plus papers the
  field filters skip (no separate "Skipped" section). Every row in it has ↩ instead of ✕: for a
  dismissed paper it undoes the dismissal; for a skipped one it brings it back for good
  (triage.json "restored"; forgotten once the paper leaves every list).
- Collections rows have ✕ too: the paper moves to a dimmed "Removed · deleted after a week" pile at the
  bottom with a red "Removed · goes in N days" tag; ↩ keeps it. After 7 days (checked at launch and on
  refresh) it leaves Collections like Remove from Collections (a saved PDF goes to the Trash).
  Stored in collection.json "removing" (id → date). The sidebar count leaves these out.
- In every Weekly list (Weekly, Nature, Science, Cell, PubMed), each row has ? and ✕ buttons.
- ✕ dims the paper and moves it to a "Dismissed" section at the very bottom (after "Skipped by your
  field filters"). It's also left out of the widget. The button turns into ↩ to bring it back.
- ? moves the paper to a "Come back later" section at the top. The paper is remembered, so it stays
  in Weekly and its journal list even after the issue (or PubMed's 7-day window)
  moves on. Click again to remove it. A paper is either dismissed or later, not both.
- Stored in Application Support/triage.json. Dismissals of papers no longer in any list are forgotten
  at refresh; "later" papers stay until you clear them.

## Browser button (bookmarklet)
- App/BrowserAdd.swift. A bookmarklet ("Add to Weekly Papers") reads the page's meta tags (citation_doi,
  prism.doi, bepress_citation_doi, dc.identifier[.doi]; citation_pmid or a pubmed.ncbi.nlm.nih.gov/<id>
  address; citation_arxiv_id or an arxiv.org address; citation_title or document.title) and opens
  `weeklypapers://add?doi=&pmid=&arxiv=&title=&url=` (DeepLink.addRequest; the main window handles "add").
- The app shows BrowserAddSheet at once ("Looking up…"), then resolves: PMID → PubMed; DOI → PubMed, then
  bioRxiv; arXiv id → arXiv (only from the arXiv tag, an arXiv DOI or an arxiv.org address, never a loose
  number). With no identifiers it tries the address (a DOI in it; nature.com/articles/<id> → 10.1038/<id>)
  and then fetches the page once for its citation_doi tag. Still not found but a DOI: the doi.org CSL
  record becomes a hand-entered-style paper (addManualPaper). Already collected → "Already in Collections".
  The sheet shows the paper with LabelPicker and Open Paper; on failure, the reason and "Add the Page as a
  Link". Metadata only; nothing is downloaded.
- Speed: single-paper lookups (browser button, PDF import) avoid Europe PMC's search, which can take
  5–20 s. DOI → PMID uses PubMed esearch `"<doi>"[doi]` (Europe PMC only if PubMed fails or gives several
  hits; the found paper's DOI must equal the asked one); the record comes from PubMed efetch XML
  (App/PubMedXML.swift, ~0.2 s), Europe PMC only as a fallback. The OA flag and PMC id are then filled in
  the background from Europe PMC (`refreshFromEuropePMC`, only those two fields). The preprint search runs
  only for 10.1101/ DOIs.
- Settings → Downloads → Browser button: "Set Up…" writes tmp/Add-to-Weekly-Papers.html (drag button +
  steps + the address to paste) and opens it in the default browser; "Copy Bookmark Address".

## iPad (same app, same project)

One target builds for macOS and iPadOS (`SUPPORTED_PLATFORMS = macosx iphoneos iphonesimulator`, `SDKROOT = auto`, device family iPad, iPadOS 26). It's a native iPad build (not Catalyst, not "Designed for iPad"). The widget target builds for both too.

**Platform split**
- `App/Platform.swift`: type aliases (`PlatformImage`, `PlatformColor`, `PlatformFont`) and shims, so shared code has few `#if`s: `Platform.copy`, `open`, `reveal` (Finder; hidden on iPad), `didBecomeActive`, `deviceName`/`deviceKind`, `ask` (NSAlert / UIAlertController), `pickFiles`/`pickFolder` (NSOpenPanel / document picker), `export` (iPad: document picker in export mode), plus small style helpers.
- Mac-only files or blocks: `NotesPDF`, `CitationExportSheet`, `DetachedNotes`, `Tour`, Cell full issues (`FullIssues` downloads watching, unzip), Finder aliases for labels, column view and extra PDF panes, the Imports sidebar section.
- iPad-only code lives in `App/Views/iPad/`: `PDFKitView+iOS.swift` (PDF view, edit-menu Highlight / Underline / Comment, tap-to-erase), `MarkdownEditor+iOS.swift` (UITextView, TextKit 1, the same `MarkdownStyler`), `PDFInk.swift` (Pencil on PDFs), `HandwritingCanvas.swift` (handwriting in notes). The Mac's AppKit views are in `NotesEditor+Mac.swift` and `WebAndPDF+Mac.swift`.
- Windows: on the Mac `openPaper(id)` opens a reader window; on iPad it shows the reader full screen over the main window (`ReaderPresenter`). Settings is the Settings scene on the Mac and a sheet on iPad (`SettingsButton`, `.showSettings`).
- App Group: `2535BCAZHN.weeklypapers` on the Mac (unchanged), `group.com.weeklypapers.app` on iPad (iOS requires the `group.` prefix). Each platform's widgets read their own app's data.

**Folder access and files**
- iPad bookmarks have no `.withSecurityScope`; the folder is chosen in Files and must be in iCloud Drive to sync with the Macs. Choosing a folder offers a restore from its backup, or joining its sync, as on the Mac.
- `App/Coordinated.swift`: PDF saves (`PDFMarkup.saveNow`) and note reads/writes go through `NSFileCoordinator` on both platforms. On iPad, files not yet downloaded from iCloud (`.name.icloud` placeholders) are downloaded before opening (`Coordinated.ensureDownloaded`).
- The device appears in `.weeklypapers/sync/` like another Mac, named after the iPad.

**Pencil on PDFs** (`PDFInk`)
- The Pencil button in the reader turns on drawing: `PDFView.pageOverlayViewProvider` puts a transparent `PKCanvasView` over each visible page, with `PKToolPicker`. Only the Pencil draws unless **Settings → Appearance → Draw with a finger too** (`pencilFingerDrawing`).
- Leaving Pencil mode, scrolling a page away or closing the paper writes the page's strokes into the PDF, replacing that page's earlier ones (`PDFMarkup.replaceInk`, one undo step "Drawing"):
  - each stroke → one **ink annotation**: a polyline of the stroke's points (relative to the annotation's bounds), border width = the stroke's average width (a marker's: the larger side of its chisel nib), colour without alpha;
  - marker strokes are `MarkerInk`, an ink annotation subclass that draws itself at 40% with multiply. PDFKit ignores an ink annotation's opacity (`/CA`, `/ca`) when drawing, but saves a subclass's own drawing as the annotation's appearance, so the Mac, Preview and other apps show markers see-through too (checked: it survives later saves by plain PDFKit).
  - All are named `wp-ink<session>-<n>`, markers `wp-ink<session>-m<n>` (session = 6 random characters, one per page per save) with author "Weekly Papers". `reloadMarks` groups them by name into one **Drawing** mark; erasing it on either platform removes the whole group.
- Turning Pencil mode on again hides a page's `wp-ink` annotations and turns them back into strokes (pen, or marker for an `m` name; uniform width), so they can be erased or added to.

**Handwriting in notes**
- **+ → Handwriting** in a notes editor (iPad) opens `HandwritingSheet`: a white PencilKit page as wide as the sheet, growing as you write.
- **Done** writes `Notes/attachments/Handwriting <date>.png` (ink rendered in light mode, 2×, on white, from the top down to 24 pt below the last stroke) and `Handwriting <date>.drawing` (`PKDrawing.dataRepresentation()`), and inserts `![[Handwriting <date>.png]]` on its own line.
- Tapping a picture whose name starts with "Handwriting " (when the cursor isn't on that line) reopens its `.drawing`; saving overwrites the same PNG, so links stay valid. The Mac and Obsidian just show the PNG.

**Not on iPad yet**: Imports, citation export (RIS/BibTeX/lists; copying one citation works), Cell full issues, extra PDF panes and layouts, column view, detached notes, notes PDF export / Add Notes to Paper, page tours, label Finder aliases, Open in Obsidian.
