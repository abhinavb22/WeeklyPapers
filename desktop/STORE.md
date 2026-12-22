# Publishing the browser extension

`npm run extension` makes both packages in `dist/extension/`. Raise `version` in `extension/manifest.json` first.

- **Chrome Web Store**: upload the `chrome` zip at chrome.google.com/webstore/devconsole (one-time $5 fee). Edge takes the same zip.
- **Firefox**: upload the `firefox` zip at addons.mozilla.org/developers (free). Choose "On your own" to get a signed file to
  hand out instead of a public listing. To try it unsigned: `about:debugging` ▸ This Firefox ▸ Load Temporary Add-on.

## Listing

**Summary:** Adds the paper you're looking at to the Weekly Papers app.

**Description:** Click the button on a paper's page (Nature, Cell, Science, PubMed, bioRxiv, medRxiv, arXiv and others), or
right-click a link to one, and it's added to your Collections in Weekly Papers. Needs the Weekly Papers app.

**Single purpose:** Send the paper on the current page to the Weekly Papers app on the same computer.

**Why each permission**
- `activeTab`, `scripting`: read the DOI, PMID or arXiv id and the title from the page's tags, only when the button is clicked.
- `contextMenus`: the "Add to Weekly Papers" item on links.
- `storage`: passes the right-clicked link to the popup. Kept in memory only, and removed at once.

**Privacy:** The extension collects nothing and contacts no server. The page's address, title and ids go to the app on the same
computer, which looks them up in public databases. If the page names no paper, the app may load the page itself once.
