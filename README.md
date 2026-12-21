# Weekly Papers

A free, non-commercial app for Mac and iPad that helps you keep up with the literature. Once a week it collects the new issues of **Nature**, **Science** and **Cell**, recent **PubMed** papers and **bioRxiv** preprints on your topics, and new papers by **people you follow**. You keep the papers that matter in **Collections**, read and annotate the PDFs, write Markdown notes and export citations. Widgets show the week's news and your reading list.

No account, no server, no ads, and no data collected. Everything stays in a folder you choose.

## Features

- **Weekly**: this week's Nature, Science and Cell issues, plus last week's PubMed papers and bioRxiv preprints that match your topics. Filter by article type and topic. Mark papers for later (**?**) or dismiss them (**✕**).
- **People**: follow researchers by name or ORCID iD. Their new papers are added every week.
- **Collections**: your own library, with labels (nested labels too, mirrored as Finder folders on the Mac), filters, search and ZIP export.
- **Reader**: a PDF viewer with find, highlights, underlines and comments saved into the PDF itself, a page or single-column view, and up to three panes (extra PDF views and notes) in several layouts.
- **Notes**: one Markdown file per paper (works with Obsidian), with live preview, pictures, tables, a "My summary" section shown in your lists, PDF export and "Add notes to paper".
- **My reading list**: an ordered list with read ticks, also as a widget.
- **Imports**: search PubMed, bioRxiv and arXiv, add papers from PDFs you already have, or add technical reports by hand.
- **Citations**: details for every collected paper are kept on disk (CSL-JSON). Copy one citation with a click, or export many as RIS, BibTeX, or Nature, Cell, Science, APA or NLM reference lists.
- **Sync**: use it on several Macs and an iPad through iCloud Drive, Dropbox or any synced folder.
- **iPad**: the same app, native on iPadOS. Write on PDFs with the Apple Pencil (saved as ordinary PDF annotations) and add handwriting to your notes.

Not on iPad yet: Imports, citation export (copying one citation works), Cell full issues, extra PDF panes, column view, detached notes and notes PDF export.

## Install

**Mac** (macOS 26 or later):

1. Download `WeeklyPapers-<version>.dmg` from the [latest release](../../releases/latest).
2. Open it and drag **Weekly Papers** to **Applications**.
3. The app isn't notarized, so the first time: right-click it in Applications → **Open** → **Open**. (Or try to open it, then go to **System Settings → Privacy & Security** and click **Open Anyway**.)

**iPad** (iPadOS 26 or later): build it from source in Xcode onto your iPad (see [Building from source](#building-from-source)). With a free Apple account the app has to be reinstalled every 7 days.

## Getting started

A short welcome appears on first launch (folder, journals and topics, then you're in). **?** at the top of a page gives a quick tour of it, and the full guide is in **Settings → Guide** (⌘?).

1. **Choose your folder**: Settings → Downloads → Choose… Saved papers, label folders, notes and citations go here.
2. **Add a free Springer Nature API key**: get one at [dev.springernature.com](https://dev.springernature.com) (free for non-commercial use), paste it in Settings → Data and click Test. It adds Nature's abstracts, article types and subjects. Nothing else needs a key.
3. **Add your topics**: Settings → Filters, with keywords such as `mitochondri*, mtDNA`.
4. **Library access** (optional): pick your university's proxy prefix, or sign in through your institution, in Settings → Downloads.
5. **Follow people** (optional): Settings → People.
6. **Add the widgets**: on the Mac, right-click the desktop → Edit Widgets → search "Weekly Papers".

## Using several devices

Put your Weekly Papers folder in iCloud Drive, Dropbox or another sync service, choose it on each Mac and turn on **Settings → Sync**. Collections, labels, the reading list and settings sync through the folder; PDFs with highlights, notes and citations are already files in it. An iPad joins the same way, with the folder in iCloud Drive. Step-by-step instructions are in [SYNC.md](SYNC.md), including [using an iPad](SYNC.md#using-an-ipad).

## Data sources

Weekly Papers uses public, documented sources: Crossref, the Springer Nature API (with your own key), the journals' table-of-contents RSS feeds, OpenAlex, PubMed (NCBI E-utilities), Europe PMC, arXiv's API, ORCID's public registry and doi.org for citation details. It doesn't scrape pages or get around publishers' access checks. PDFs come from open-access sources, through your own library access, or through your own browser. Updates run on a fixed weekly schedule rather than every time the app opens.

Your API key and library session cookies are stored in your Keychain. Nothing is sent anywhere except the lookups above. See the [privacy policy](https://abhinavb22.github.io/WeeklyPapers/privacy.html).

## Building from source

Open `WeeklyPapers.xcodeproj` in Xcode 26 or later. There are two targets, **WeeklyPapers** (the app) and **WeeklyPapersWidget**, and each builds for both macOS and iPadOS.

The app and widget share an App Group, so to build under your own Apple ID change the signing team and the App Group identifiers to your own:

- Mac: `2535BCAZHN.weeklypapers` in `Config/App.entitlements`, `Config/Widget.entitlements` and `Shared/Shared.swift`.
- iPad: `group.com.weeklypapers.app` in `Config/App-iOS.entitlements`, `Config/Widget-iOS.entitlements` and `Shared/Shared.swift`.

**On an iPad:** connect it, choose it as the run destination and press Run. On the iPad, trust the developer once in **Settings → General → VPN & Device Management**.

### Project layout

| Path | What's there |
| --- | --- |
| `App/` | Models, data sources, sync, citations, notes, library logic |
| `App/Views/` | SwiftUI views shared by Mac and iPad, plus Mac-only `+Mac` files |
| `App/Views/iPad/` | iPad-only code: PDF view, Pencil drawing, handwriting, Markdown editor |
| `Shared/` | Code and storage shared between the app and its widget |
| `Widget/` | The two widgets (this week's papers, reading list) |
| `Config/` | Info.plists and entitlements for each target and platform |
| `docs/` | The privacy policy page (GitHub Pages) |
| `Artwork/` | App icon sources and `make_icon.py` |

[SPEC.md](SPEC.md) describes how every feature works, and [SYNC.md](SYNC.md) how syncing works.

## License

[MIT](LICENSE)
