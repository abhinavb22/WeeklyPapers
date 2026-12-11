# Using Weekly Papers on two Macs (or a Mac and an iPad)

Weekly Papers can keep two or more Macs the same, for example an iMac at work and a MacBook Air at home. It has no account and no server. Your Weekly Papers folder sits in a sync service you already use, and the app keeps the rest in step through that folder.

Works with: **iCloud Drive**, **Dropbox**, **Google Drive**, **OneDrive**, **Syncthing**, or anything else that keeps a folder the same on several Macs.

---

## Setting it up

### On your first Mac

1. **Put the folder in your sync service.** In Finder, drag your Weekly Papers folder into iCloud Drive (or your Dropbox / Google Drive folder).
   - To find the folder, use **Settings → Downloads → Show Papers**. The Weekly Papers folder is the one that contains *Papers*.
2. **Choose it again in the app**: **Settings → Downloads → Choose…**, then select the folder in its new place.
3. **Turn on sync**: **Settings → Sync → Sync this Mac through my folder**.
   - The Sync tab shows the folder with a green tick when it's inside a sync service.

### On your other Mac

1. **Wait for the folder to arrive.** Open it in Finder and make sure it's finished syncing: no cloud or progress icons next to *Papers* or *Notes*.
2. **Install Weekly Papers.** See the [README](README.md#install).
3. **Choose the same folder**: on first launch, or in **Settings → Downloads → Choose…**.
4. **Click Turn On Sync** when the app asks *"Sync with …?"*. If you missed it, use **Settings → Sync** instead.
5. **Add your Springer key** (Settings → Data) **and library access** (Settings → Downloads) on this Mac too. They live in each Mac's Keychain and never leave it.

That's it. Within a minute or so, the second Mac shows the same Collections, labels, reading list and settings.

> **Tip (iCloud Drive):** right-click the folder in Finder → **Keep Downloaded**. Otherwise macOS may keep only placeholders of PDFs you haven't opened for a while. They still open, but only once they've downloaded, so not while you're offline.

---

## What syncs

| | How |
|---|---|
| Collections: papers, labels, dates added, papers marked ✕ | through the app |
| My reading list: order and read ticks | through the app |
| Come back later / Dismissed | through the app |
| Topics, people, journals, filters, appearance and other settings | through the app |
| PDFs, including your highlights, underlines and comments | as files in the folder |
| Supplementary files | as files in the folder |
| Notes and their pictures | as files in the folder |
| Citations | as files in the folder |
| Label folders in *Collections/* | as files in the folder |

**Stays on each Mac**
- Springer API key and library sign-in, kept in the Keychain.
- The weekly issues. Each Mac checks Nature, Science, Cell, PubMed and bioRxiv on its own schedule.
- Last-read page and window positions.
- Downloads for reading (*tmp*). While sync is on, they're kept in the app's own storage on each Mac, so they don't fill up your sync service.
- The sync switch itself.

---

## How it works

- Each Mac writes one file, `.weeklypapers/sync/<this Mac>.json`, inside your folder. It reads the other Macs' files and never writes them. So your sync service never sees two Macs editing the same file, and never makes "conflicted copy" files of them.
- Every paper, label, reading-list entry and setting remembers when it last changed. When the Macs disagree, **the newest change wins**, including removals. All Macs end up the same.
- The app checks for the other Macs' changes every 15 seconds while it's open, and right after you change something. How soon a change arrives depends on your sync service; iCloud Drive and Dropbox usually take seconds to a minute.
- **The first time a Mac joins**, the two Macs' Collections are combined, so nothing is lost. Where both have a different setting, the Mac that was already syncing keeps its own.
- The Macs' clocks decide which change is newer. macOS sets the time automatically, so this only matters if you've turned that off.

---

## Things to keep in mind

- **One Mac at a time for the same note or PDF.** Notes and annotated PDFs are ordinary files. If you edit the same note, or highlight the same PDF, on both Macs before the sync service has caught up, it may keep two copies. iCloud keeps the newer one and saves the other as a version; Dropbox adds a "conflicted copy" file. Everything else in the table above merges on its own.
- **Label folders** hold Finder aliases to the PDFs in *Papers/*. Aliases open on both Macs when your macOS user name is the same on both. If it isn't, they may not open on the second Mac. Your labels themselves, in the app, always sync.
- **A Mac you no longer use:** **Settings → Sync → Forget** moves its sync file to the Trash. What it shared stays.
- **Turning sync off** on a Mac keeps everything there as it is. It just stops sharing changes. Turn it back on later and the changes you made in the meantime are shared then.
- **Changing folders:** if you choose a different folder while sync is on, the app treats it as a fresh start in that folder.

---

## Using an iPad

The iPad joins the same way as another Mac, with one difference: **the folder must be in iCloud Drive**. An iPad can't reach a folder that's only on a Mac, and Dropbox or Google Drive folders don't work as reliably there.

1. **On a Mac, move the folder into iCloud Drive** and choose it again (steps above), with sync turned on.
2. **Install Weekly Papers on the iPad.** For now that means building it from source in Xcode (see the README).
3. **Choose the folder**: the app asks on first launch (or **Settings → Downloads → Choose…**). In Files, tap **iCloud Drive**, then select the Weekly Papers folder.
4. **Tap Turn On Sync** when asked, then add your Springer key and library access on the iPad too.

Good to know:
- PDFs and notes that haven't downloaded to the iPad yet are fetched when you open them, so the first open needs a connection.
- Writing on PDFs with the Apple Pencil is saved into the PDF as ordinary annotations, like your highlights, so your Macs show it.
- Handwriting in notes is saved as a picture in *Notes/attachments/*, plus a *.drawing* file the iPad uses to edit it again.
- Some things are Mac-only for now: Imports, citation export, Cell full issues, extra PDF panes and layouts, single-column view, notes in their own window, PDF export of notes and the page tours. Label folders (Finder aliases) aren't written on the iPad; labels themselves sync.

---

## Troubleshooting

**The other Mac doesn't show my changes.**
- Is the folder finished syncing on both Macs? Check for cloud or progress icons in Finder.
- Open **Settings → Sync** on both Macs. Each should list the other under *Macs*, with a recent "changed" time.
- Do both Macs use the same folder? The *Folder* line in Settings → Sync should end in the same place.

**Settings → Sync says the folder doesn't look synced.**
The folder isn't inside iCloud Drive or a cloud-storage folder (Dropbox, Google Drive and OneDrive live in `~/Library/CloudStorage`). Move it there in Finder and choose it again in Settings → Downloads. If you use a sync tool the app doesn't recognise, such as Syncthing, sync still works and you can ignore the message.

**A Mac shows up twice in the list.**
That happens after reinstalling the app on the same Mac, because each install gets its own identity. Click **Forget** on the older entry.

**Where is the sync data?**
In the hidden folder `.weeklypapers/` inside your Weekly Papers folder: one JSON file per Mac in `sync/`, next to `backup.plist`. In Finder, press ⇧⌘. to show hidden files. Don't edit these files by hand.
