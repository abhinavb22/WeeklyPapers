# Weekly Papers for the desktop (Electron): porting plan

The Electron + TypeScript version of Weekly Papers for macOS, Windows and Linux. Since 22 December 2026 it's the only version being
developed: it replaces the Swift Mac app, which stays as the reference and is still what the iPad app is built from. Both can be installed on
the same Mac (this one is `com.weeklypapers.desktop`). `SPEC.md` in the repo root remains the source of truth for how features behave; this
file says what gets built, in what order, and when each step counts as done.

## Ground rules

- All new code lives in `desktop/`. The Mac's widgets are the exception: they're the Swift ones in `Widget/` and `Shared/`.
- **The user's folder is shared with the Mac app.** PDFs, notes, citations and sync files must stay
  readable and writable by both. This matters more than any single feature.
- Same data rules as the Mac app: public APIs and feeds only, no scraping, no getting around bot checks,
  paywalled PDFs only when the user asks for them.
- **Development and testing happen on a Mac first**, then Windows and Linux. Everything must be portable. GitHub builds and tests Windows, Linux and Mac on every push, so fix a failure on any of
  them before going on. Use a copy of the library (`desktop/sample/`), never the live one.
- Check on real computers now and then: PDF scrolling and sharpness on Windows (now), folder and locked files
  (after step 4), sync between a Mac and a PC (after step 8), installers and passwords (step 9).
- Steps are done in order. Step 1 is a gate: if it fails, the approach changes before more is built.

## Choices

| Area | Choice | Why |
|---|---|---|
| Shell | Electron, electron-vite, electron-builder | Same Chromium on both systems |
| Interface | React + TypeScript | Large ecosystem, good fit for lists and panes |
| PDF | PDFium compiled to WebAssembly (`@embedpdf/pdfium`, MIT) | One engine can draw pages and write annotations |
| PDF fallback | PDF.js to draw, a separate library to write | Only if PDFium fails step 1. `pdf-lib` has had no release since 2022 |
| Notes editor | CodeMirror 6, in a shadow root so it can add styles under the strict content policy | Can hide Markdown markers away from the cursor, like the Mac's Live mode |
| Storage | JSON files, as on the Mac | Matches the Mac's data model; no database needed |
| Tests | Vitest; Playwright for a few whole-app checks | |

Avoid because of licensing (the app is MIT): `mupdf` (AGPL) and `citeproc` (CPAL/AGPL). Citation styles are
ported from `App/Citations.swift` instead.

## Not in the desktop version

*Drawing* with Apple Pencil, and widgets on Windows and Linux. (On the Mac, Apple Intelligence summaries are for the widgets only.) Existing Pencil drawings in PDFs
and handwriting pictures in notes must still display and must survive saving.

## Risks to design around

1. **Sync could delete Mac settings.** In `SyncMerge.stamp`, a key missing from a device's state is recorded
   as a deletion. The desktop app must carry every key it doesn't understand (for example
   `s|widgetSelection`) through unchanged, or a Mac would lose those settings.
2. **Dates.** `collection.json`, `triage.json` and `reading-list.json` use Swift's default date encoding
   (seconds since 1 January 2001). Sync times use seconds since 1970. `citations.json` uses ISO 8601.
3. **Label folders.** Macs fill `Collections/<Label>/` with Finder aliases and rewrite those folders. The spec
   notes that Google Drive rejects symlinks. The desktop app leaves these folders alone at first; labels
   work inside the app.
4. **File names.** Windows forbids characters such as `: ? * |`, names such as `CON`, trailing dots, and
   by default long paths. Notes and attachments made on a Mac may contain some of these.
5. **Files in use.** Windows refuses to replace a file another program has open. Saving needs a retry and
   a clear message, never a lost markup.
6. **Passwords and sessions on Linux.** Electron's `safeStorage` has no strong protection when no keyring is
   available. In that case the API key and school session are kept for the current run only.
7. **Simultaneous edits.** The same PDF or note edited on two computers before the cloud service catches up
   gives a conflict copy. The desktop app must save only when something changed and check the file's
   modification date first.

---

## Part A: first usable version

### Step 0. Baseline
- [x] Bring the latest Mac code and `SPEC.md` onto `main`, then merge `main` into this branch, so the port
      follows the current behaviour.
- [x] Make a sample "Weekly Papers" folder from a Mac (a few open-access papers with markups, notes, labels
      and sync files) to test against. Kept out of the public repo unless every file may be shared.

**Done when:** the branch has the current spec and there is a sample folder to test with.

### Step 1. PDF prototype (gate)
- [x] Bare Electron window that opens a PDF, scrolls smoothly, zooms and selects text.
- [x] Highlight, underline and comment, saved into the PDF the way `PDFMarkup` in
      `App/Views/WebAndPDF.swift` does it: standard annotations, one per line, grouped as `wp-<id>-<n>`,
      comment text on the first line.
- [ ] Open the result in Preview, the Mac app and Zotero; edit it there; open it again here.
- [ ] Try a long paper, a scanned one, a password-protected one, and one with Pencil drawings.
- [ ] Run it on Windows and Linux.

Findings: PDFium is good enough to continue on. Its incremental save appends every object it has read and
nearly doubles large papers, so the whole file is rewritten instead, as on the Mac. Still open before the gate
is passed: the check in Preview, the Mac app and Zotero, and a run on a real Windows machine.

**Done when:** markups survive the round trip in both directions and scrolling feels smooth on both systems.
**If it fails:** try the PDF fallback above before going further.

### Step 2. App skeleton and automatic builds
- [x] Project in `desktop/` with main, preload and renderer parts, strict TypeScript, linting and tests.
- [x] Security defaults: context isolation and sandbox on, no Node in pages, a narrow typed bridge between
      page and system, publisher sites in their own isolated session.
- [x] Window, menus, keyboard shortcuts (Ctrl on Windows and Linux; on a Mac, the Swift app's), light and dark colours from `Palette.swift`.
- [x] GitHub Actions builds and tests on Windows, Linux and Mac for every push to this branch.

**Done when:** every push produces an app that opens on both systems.

### Step 3. Data sources
- [x] Port the models and ids from `App/Models.swift`. Paper ids must be identical to the Mac's.
- [x] Port Crossref, Springer Nature, journal RSS, OpenAlex, PubMed, Europe PMC, bioRxiv, medRxiv and arXiv from
      `App/Sources.swift`, `App/ArXiv.swift` and `App/PubMedXML.swift` (`src/core/`). Imports (item 11) will use the
      single-paper lookup. ORCID comes with people (item 10).
- [x] Content types, topic matching, field filters, duplicate removal by DOI.
- [x] The weekly refresh schedule, retry limits and offline behaviour from `App/UpdateSchedule.swift`.
- [x] Tests on API responses, so they run without the network.
- [ ] Try Springer Nature with a real key.

Findings: the Swift files and this port were run side by side on live data for 7 journals, PubMed, bioRxiv and arXiv
(21 December 2026). Ids, details, types, topics, file names, links and dates were the same. PRL couldn't be compared
(Crossref refused the Swift run). Crossref refuses simultaneous requests, so they are queued here.

**Done when:** the same settings give the same week's papers, ids and types as the Mac app.

### Step 4. Storage and folder
- [x] Folder choice and `Papers/`. Asked for when it's first needed, not at launch.
- [x] PDFs fetched for reading, deleted after 30 days. In the app's own folder, not the shared `tmp/` (the Mac app does the
      same while syncing), and counted from the last change, so recently marked copies stay.
- [x] `Notes/`, with pictures in `Notes/attachments/`.
- [x] `Citations/` (item 12).
- [x] Collections, labels (including nested ones), dismissed, come back later, reading list, as the Mac's JSON files in
      the app's own folder.
- [x] Safe writes (write to a temporary file, then replace), Trash / Recycle Bin instead of deleting.
- [x] PDF file naming identical to the Mac's, checked against Windows' rules.

Findings: a folder the Mac app uses is brought in once, from its `.weeklypapers/backup.plist` (which item 18 covers for
reading; it is never written). Without sync (step 8) nothing goes back to the Mac except PDFs in `Papers/`: ones saved here
appear there, and ones moved to the Trash here are gone there; and notes, which are the same files. So papers waiting for deletion on the Mac aren't brought in, or
this app could delete a PDF the Mac has since kept. Tested with a copy of a real folder holding the Boltz-1 paper
(`sample/`): nothing in it changed, and highlights made on the Mac show in the reader.

**Done when:** the app opens the sample folder, and restarting or a crash loses nothing.

### Step 5. Main window
- [x] Sidebar, Weekly and per-journal lists, paper rows, type and topic filters, search.
- [x] Dismissed and Come back later piles, reassigning types.
- [x] Collections with label picker and filters, My reading list.
- [x] Settings, in a window that looks like the Swift app's (see `SPEC.md` ▸ Settings). Different here: a saved API key shows as dots, as
      the page never gets it; and "Show tmp" opens the app's own folder of fetched PDFs. Automatic downloads are on at first, as on the Mac: open-access research in
      Nature's journals, one at a time, into the app's own folder. A failed one is tried again after an hour.
- [x] Test for the Springer Nature key and for topics (last week's papers per source). Topics are counted when Test is clicked, not
      while typing as on the Mac.
- [x] Save File in a paper's menu. It opens the reader when the site wants a sign-in or the user's own browser.
- [ ] Keyboard use, screen-reader names and 100–200% display scaling.

**Done when:** a week's triage can be done from start to finish without the Mac app.

### Step 6. Reader
- [x] Turn the prototype into the full reader: zoom, fit, last page, find, page and column view.
- [x] Highlight, underline, comment, erase, colours, undo and redo, comments pane, all-marks panel.
- [x] Save file, Save a Copy, drop a PDF on the window.
- [x] Nature sign-in and library proxy in the built-in browser, with the session kept securely. Settings ▸ Downloads can sign in beforehand.
- [x] Science, Cell, PubMed and bioRxiv in the user's own browser, with the 5-minute Downloads watch.
- [ ] Sign in through a real university library, and download a real Science paper.

Findings: Chromium shows PDFs in its own viewer, so the sign-in browser asks for them as attachments to get the file.
Removed marks are only hidden until the file is written, so undo brings back marks from any app exactly. Tried on
nature.com (21 December 2026): an open-access paper opened by itself, and a paywalled one showed the sign-in page.

Zoomed in, a trackpad swipe keeps to its main direction (`axisLock.ts`), as macOS's scroll views do. Chromium has no
setting for it. The bounce at the edges is lost while the page is wider than the window.

**Done when:** a Nature paper and a Science paper can each be opened, marked up and saved.

### Step 7. Notes
- [x] Notes pane beside the PDF and the Notes page, with Source, Live and Reading modes.
- [x] Properties block, summaries, quotes from the PDF, pictures, tables, task boxes.
- [x] Linked and standalone notes; the same note open in two places stays in step.
- [x] Opening an existing note without editing it must not change a single byte.
- [ ] Edit a note here, in the Mac app and in Obsidian in turn.

Findings: a note changed elsewhere during typing is never overwritten: the editor asks which version to keep, or, when its
window is closing, saves its own as "… (my version).md". Windows line ends are kept. Detached notes are item 15; notes as
PDF, item 16. The Notes page has a paper picker instead of the Mac's Collections panel.

**Done when:** notes made on a Mac or in Obsidian open, edit and save correctly here, and the reverse.

### Step 8. Sync with Macs
- [x] Port `App/SyncMerge.swift` and `App/FolderSync.swift` with the same file format and tie-break rule (`src/core/sync.ts`, `src/main/sync.ts`).
- [x] Pass unknown keys through unchanged (risk 1), and known ones with values this version can't read.
- [x] Joining an existing folder: the Macs' values win, as when a second Mac joins.
- [x] Shared test cases (`test/sync/cases.json`) run against both the Swift and TypeScript merge code. On a Mac, `npm test` also compiles the
      Mac app's merge code and models into a stand-in Mac that syncs with this app through a folder.
- [x] Sync settings page.
- [ ] Try it with the real Mac app on a copy of a folder, then with Dropbox and Google Drive on Windows, and a synced folder on Linux.

Findings: the Macs compare papers as text, so this app writes them exactly as Swift does. Any other spelling would come back as a change
with a newer time, which could undo a real one.
Different here, all within the same format:
- What this app had before it was the first to sync gets the time -0.5, so a Mac that starts later (0) isn't overruled.
- It joins only once every device's file can be read, and one paper known by two ids becomes one, under the id used there.
- A change is always newer than the value it replaces, even when this computer's clock is behind.
- If its own Collections, reading list, triage or settings file is lost or damaged, that part comes back from the ledger instead of being
  shared as deletions. The ledger is only saved after those files are.
- While syncing it doesn't forget dismissals, as another computer may still list the paper; nor collect a removed paper again because its PDF
  is still there; nor delete papers a week after ✕ before it knows what the others did.

**Done when:** a Mac and a PC converge after edits on both, including offline edits, with no settings lost.
Test on a **copy** of a real folder first.

### Step 9. First beta
- [ ] Windows installer; AppImage and `.deb` for Linux. (Set up in `package.json`; not tried on real computers.)
- [ ] `weeklypapers://` links registered on both systems.
- [x] Updates through GitHub Releases (`src/main/updates.ts`). The rules are those in `SPEC.md` ▸ Updates.
- [ ] Update from one published release to the next, on each system.
- [ ] Licence notices, privacy page checked against what the app sends.
- [ ] Try it on clean Windows 11, Ubuntu and Fedora machines.

Trying a change first: `npm run test-copy` builds and opens "Weekly Papers Test" (`scripts/test-app.mjs`), with its own logo, settings and a
copy of the installed app's library in `~/Weekly Papers Test`; `-- --fresh` copies the library again. It has no widgets and doesn't update itself.

Releasing: raise `version` in `package.json`, commit, push, then `npm run release`. It makes a draft with the Mac app; GitHub adds Windows and
Linux from the tag. Nothing reaches anyone until the draft is published. Versions start at 2.0.0, as 1.x were the Swift app's.

Findings: tried on a Mac with two signed builds and a local server (22 December 2026): Restart to Update and installing on quitting. macOS
only accepts an update signed like the installed app, so changing to a Developer ID certificate (item 26) needs one install by hand.

**Done when:** someone else can install it, choose a folder and read this week's papers unaided.

---

## Part B: catching up with the Mac app

Ordered by how much they are likely to be missed.

10. [x] **People**: following researchers, ORCID search, weekly merge. The rules are those in `SPEC.md` ▸ People.
    Different here: each person is fetched and remembered separately (`people.json`), so adding someone doesn't fetch
    everyone again, and a failure affects only that person. The widget choices don't apply.
11. [x] **Imports**: PubMed, bioRxiv and arXiv search, import from PDFs, add manually. The rules are those in `SPEC.md`.
    Different here: a PDF that couldn't be looked up for lack of a connection says so; and a PDF fetched earlier is
    never replaced by an imported one, as it may have marks.
12. [x] **Citations**: `citations.json`, copy citation, export to RIS, BibTeX, CSL-JSON and styles. Compared with the Swift
    code on 233 real records in all nine formats: the same but for backslashes in BibTeX, which Swift escapes wrongly.
    Different here: doi.org's type names are turned into CSL's (`journal-article` → `article-journal`); a lookup that
    fails for lack of a connection is tried again rather than put off for a week; records are only dropped for
    papers removed in this app, or on another computer while syncing; and a damaged `citations.json` is left alone.
13. [x] **Browser button** and handling of `weeklypapers://add`. The rules are those in `SPEC.md`.
    Different here: a browser extension (`extension/`, for Chrome 127 or later and browsers like it) instead of the
    bookmark, which still works. Its popup opens the link, so the browser's permission can be remembered once for the
    extension instead of once per site. It also has a shortcut (Alt+Shift+W) and a right-click item on links. Settings ▸
    Browser chooses whether this app gets `weeklypapers://` links, as the Swift app uses them too. macOS may give them
    to a newly built copy before that's chosen; the tick shows which app has them.
    Cancelling a lookup adds nothing; a paper isn't added from its DOI's record while PubMed can't be reached; and
    pages on this computer or the local network are never fetched. The Mac widget's links are understood as well.
    `npm run extension` packs it for Chrome and Firefox (see `STORE.md`); links on Linux need the `.deb`.
    Still to do: publish both, and try Firefox and the `.deb` on real computers.
14. [x] **Supplementary files**, dropping files on a paper's row, the dropped-files sheet and Manage Files. The rules are those in `SPEC.md`.
    Different here: a PDF open in the reader stays open, with its marks, when Manage Files gives it another role; dropped files that can't be
    read are reported; and on Windows and Linux "Add Supplementary Files…" takes files only (folders can be dropped).
15. [x] **Several PDF panes**, layouts, pop-out PDF and detached notes. The rules are those in `SPEC.md`. A window of its own is drawn by the
    reader's page (`PopOut` in `Panes.tsx`), so it's the same PDF, marks, undo and notes, not a copy kept in step. That means code for the PDF
    and notes must use its own element's window and document, not the global ones.
    Different here: dragged onto the reader, the notes' window goes back after being held there for a moment, as Electron can't tell when the
    mouse is let go; on Linux only the button and closing it do that. A pane's divider also moves with the arrow keys.
16. [x] **Export**: ZIP exports, notes as PDF, Add Notes to Paper. The rules are those in `SPEC.md`. ZIPs are written by `src/main/zip.ts`, as packages
    either can't keep links or can't go past 4 GB. Notes are printed by a hidden window (`src/main/notePdf.ts`), and their footer has the Swift
    app's words, so each app replaces the other's pages.
    Different here: on Windows "Everything" always has copies in the label folders, as links don't unpack there; adding notes from the Notes
    page while a reader has the paper open is done by that reader; and undo starts afresh after adding or removing notes.
17. [x] **Cell full issues**. The rules are those in `SPEC.md`. They're kept in the app's own folder (`Full issues/`), like fetched PDFs.
    Different here: a paper opened from one is copied to the fetched PDFs first, so marks go into the copy and stay for 30 days after the last
    change; papers in Collections from earlier issues are matched too; the download goes to the Trash instead of being deleted; and the app says
    when nothing came, or when the download was of another issue. Still to be tried with a real download from cell.com.
    Emailing a paper works from its row, with the wording chosen in Settings ▸ Email (link only; mail
    links can't carry attachments, and on Windows a long abstract is cut short, as longer links don't open).
18. [x] **Backup and restore**. The Mac's `backup.plist` is only read, never written. This app's own are in
    `.weeklypapers/backups/<device>/`: `latest.json`, saved 5 seconds after a change, and a dated copy for each of the last seven days that had
    changes. Each computer has its own, so two never write the same file. Different here: the dated copies; Settings ▸ Backup restores any of
    them, from any computer, and keeps what was there first; and if the app's own files are missing or damaged at launch, it offers the backup
    (while syncing, sync brings them back instead). Papers marked with ✕ get their week again after restoring, so no PDF goes to the Trash at once.
19. [ ] **Quick start and page tours**, reworded for Windows and Linux. The Guide is done: Settings ▸ Guide (`src/renderer/guide.ts`), from
    `App/Guide.swift` with what's different here, and other names for things on Windows and Linux.
20. [ ] **Label folders** as Windows shortcuts or Linux links, only if risk 3 has a safe answer.

## Part C: 1.0

21. [ ] Fix beta feedback; check speed and memory with a large library.
22. [ ] Decide on Windows code signing (unsigned installers show a SmartScreen warning), Microsoft Store and Flathub.
23. [ ] Update `README.md`, `SPEC.md` (a Windows and Linux section) and `SYNC.md`, then merge into `main`.
24. [x] **Same look as the Mac app**: sidebar, header, filters, paper rows, reading list, notes list and the reader's
    toolbar. Icons are
    our own drawings, as Apple's may only be used on Apple's systems. The ? tours come with item 19.

25. [x] **Mac widgets**: the Swift app's own, compiled into this one when it's packaged (`scripts/widgets.mjs`), with their settings.
    Three pieces of Swift in `widget/`: a helper program for the storage shared with the widgets and Apple Intelligence (`main.swift`), and a
    module that asks macOS to redraw them (`reload.swift`). The module runs inside the app because macOS refuses that from the helper.
    They need the team's certificate, so apps built on GitHub have none; they need macOS 26; and `npm run dev` has none.
    Different here: AI summaries are written only for papers in the widget. The storage is this app's own, apart from the Swift app's.
    `node test/app.mjs widgets <packaged app>` tests all but how they look.
26. [ ] **Distributing the Mac app**: a Developer ID certificate, notarization and a `.dmg`. Without them it only opens easily on Macs it was
    built on.

## Where it stands

`npm run dev` in `desktop/` opens the weekly window; `npm run package:local` makes an app called WeeklyPapers-electron
in `dist/local/`, to tell it from the Mac app. Titles open the reader, which finds or
fetches the PDF. Notes open beside the PDF and on the Notes page. Syncs with
Macs (step 8), still to be tried with real ones. Next: the first beta (step 9), and what's left of step 5 (keyboard, screen readers and scaling).

## Decisions for the owner

| Decision | Needed by | Suggestion |
|---|---|---|
| Does the PDF prototype feel good enough? | End of step 1 | Try it on a real Windows or Linux machine |
| Which computers are available for testing? | Step 1 | One Windows 11, one Ubuntu; virtual machines are fine early on |
| Pay for Windows signing, or use the Microsoft Store? | Step 9 | Unsigned for the beta, decide before 1.0 |
| Which Linux formats? | Step 9 | AppImage and `.deb` first, Flathub at 1.0 |
