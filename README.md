# Weekly Papers

A free, non-commercial app for Mac (and iPad) for keeping up with the literature. It collects each week's **Nature**, **Science** and **Cell** issues, recent **PubMed** papers and **bioRxiv** preprints on your topics, and papers by **people you follow**. You keep what matters in **Collections**, read and annotate the PDFs, write Markdown notes and export citations. Two desktop widgets show the week's news and your reading list.

## Features

- **Weekly**: this week's Nature, Science and Cell issues, plus last week's PubMed papers and bioRxiv preprints matching your topics. Filter by article type and topic; mark papers for later (**?**) or dismiss them (**✕**).
- **People**: follow researchers by name or ORCID iD; their new papers are added every week.
- **Collections**: your own library, with labels (mirrored as Finder folders), filters and ZIP export.
- **Reader**: PDF viewer with highlights, underlines and comments saved into the PDF; page or single-column view; up to three panes (extra PDF views and notes) in several layouts.
- **Notes**: one Markdown file per paper (Obsidian-compatible), with live preview, pictures, tables, a "My summary" section shown in your lists, PDF export and "Add notes to paper".
- **My reading list**: an ordered list with read ticks, also as a widget.
- **Imports**: search PubMed, bioRxiv and arXiv; add papers from PDFs you already have; add technical reports by hand.
- **Citations**: details for every collected paper kept on disk (CSL-JSON); copy one citation with a click or export many as RIS, BibTeX, or Nature, Cell, Science, APA or NLM reference lists.
- **Widgets**: this week's news, and your reading list.
- **Sync**: use it on several Macs through iCloud Drive, Dropbox or any synced folder (no account or server).
- **iPad**: the same app runs on iPad and syncs through iCloud Drive. Write on PDFs with the Apple Pencil (saved as ordinary PDF annotations) and add handwriting to your notes.

## Install

1. Download `WeeklyPapers-1.0.dmg` from the [latest release](../../releases/latest).
2. Open it and drag **Weekly Papers** to **Applications**.
3. The app isn't notarized by Apple, so the first time: right-click it in Applications → **Open** → **Open**. (Or try to open it, then go to **System Settings → Privacy & Security** and click **Open Anyway**.)

Requires macOS 26 or later.

**iPad** (iPadOS 26 or later): there's no download yet. Build it from source in Xcode onto your iPad (see below); with a free Apple account the app has to be reinstalled every 7 days.

## Getting started

A short visual welcome appears on first launch (folder, journals and topics, then you're in), and **?** at the top of a page gives a quick tour of it; the full guide is in **Settings → Guide** (⌘?).

1. **Choose your folder**: Settings → Downloads → Choose… Saved papers, label folders, notes and citations go here.
2. **Add a free Springer Nature API key**: get one at [dev.springernature.com](https://dev.springernature.com) (free for non-commercial use), paste it in Settings → Data and click Test. It adds Nature's abstracts, article types and subjects; nothing else needs a key.
3. **Add your topics**: Settings → Filters, with keywords such as `mitochondri*, mtDNA`.
4. **Library access** (optional): your library's proxy prefix, or sign in through your institution, in Settings → Downloads.
5. **Follow people** (optional): Settings → People.
6. **Add the widgets**: right-click the desktop → Edit Widgets → search "Weekly Papers".

## Using two Macs

Keep an iMac and a MacBook (or more Macs) the same: put your Weekly Papers folder in iCloud Drive, Dropbox or another sync service, choose it on each Mac and turn on **Settings → Sync**. Collections, labels, reading list and settings sync through the folder; PDFs with highlights, notes and citations are already files in it. Step-by-step instructions: [SYNC.md](SYNC.md), including [using an iPad](SYNC.md#using-an-ipad).

## Data sources

Weekly Papers uses public, documented sources: Crossref, the Springer Nature API (with your own key), the journals' table-of-contents RSS feeds, OpenAlex, PubMed (NCBI E-utilities), Europe PMC, arXiv's API, ORCID's public registry and doi.org for citation details. It doesn't scrape pages or get around publishers' access checks: PDFs come from open-access sources, through your own library access, or through your own browser. Updates run on a fixed weekly schedule rather than every time the app opens.

Your API key and library session cookies are stored in your Keychain. Nothing is sent anywhere except the lookups above.

## Building from source

Open `WeeklyPapers.xcodeproj` in Xcode 26 or later. The app and widget share an App Group, so to build under your own Apple ID change the signing team and the App Group identifier (in the entitlements files in `Config/` and in `Shared/`) to your own.

**On an iPad:** connect it, choose it as the run destination in Xcode and press Run. The iPad build uses its own App Group (`group.com.weeklypapers.app`, in `Config/App-iOS.entitlements` and `Config/Widget-iOS.entitlements`); change it to your own as well. On the iPad, trust the developer once in **Settings → General → VPN & Device Management**.

`SPEC.md` describes how every feature works.

## License

[MIT](LICENSE)
