import SwiftUI

/// "My reading list": drag papers into the order you'll read them; tick the circle when you've read
/// one (it moves down to "Read"). Click a title to open its PDF. The widget shows the top 5 unread.
struct ReadingListView: View {
    @Environment(Library.self) private var library
    @Environment(\.openWindow) private var openWindow

    var body: some View {
        let unread = library.unreadReading
        let read = library.finishedReading
        Group {
            if library.readingList.isEmpty {
                ContentUnavailableView("Your reading list is empty", systemImage: "checklist",
                                       description: Text("In Collections, click the list button next to a paper to add it here."))
            } else {
                List {
                    Section {
                        if unread.isEmpty {
                            Text("All read. Add more from Collections.").foregroundStyle(.secondary)
                        }
                        ForEach(unread) { item in row(item) }
                            .onMove { library.moveUnread(from: $0, to: $1) }
                    } header: {
                        SectionHeader(title: "To read", count: unread.count, symbol: "circle", color: .red)
                    } footer: {
                        if unread.count > 1 {
                            Text("Drag papers to change the order. The widget shows the top 5.")
                                .font(.caption).foregroundStyle(.secondary)
                        }
                    }
                    if !read.isEmpty {
                        Section {
                            ForEach(read) { item in row(item) }
                        } header: {
                            HStack {
                                SectionHeader(title: "Read", count: read.count, symbol: "checkmark.circle.fill", color: .gray)
                                Spacer()
                                Button("Clear read") { library.clearFinishedReading() }
                                    .buttonStyle(.link).font(.caption)
                            }
                        }
                    }
                }
                .listStyle(.inset)
                .scrollContentBackground(.hidden)
                .background(Palette.page)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .navigationTitle("My reading list")
        .navigationSubtitle("\(unread.count) to read · \(read.count) read")
        .onAppear { library.loadReadingList() }
    }

    private func row(_ item: ReadingItem) -> some View {
        ReadingRow(item: item)
            .contextMenu {
                Button("Open") { openWindow(id: "reader", value: item.id) }
                if !item.read { Button("Move to Top") { library.moveToTop(item.id) } }
                Button(item.read ? "Mark as Unread" : "Mark as Read") { library.toggleRead(item.id) }
                if let p = library.paper(id: item.id), let file = library.readableFile(for: p) {
                    Button("Show in Finder") { NSWorkspace.shared.activateFileViewerSelecting([file]) }
                }
                Divider()
                Button("Remove from Reading List") { library.removeFromReadingList(item.id) }
            }
    }
}

/// A reading-list row, Reminders-style: tick circle on the left, title (opens the PDF), source.
private struct ReadingRow: View {
    @Environment(Library.self) private var library
    @Environment(\.openWindow) private var openWindow
    @State private var hoveringTitle = false
    @State private var abstractExpanded = false
    @AppStorage(TitleFont.key) private var titleFontChoice = TitleFont.charter.rawValue   // redraws on change
    let item: ReadingItem

    var body: some View {
        let paper = library.paper(id: item.id)
        HStack(alignment: .top, spacing: 12) {
            Button { library.toggleRead(item.id) } label: {
                Image(systemName: item.read ? "checkmark.circle.fill" : "circle")
                    .font(.title2)
                    .foregroundStyle(item.read ? Color.red : Color.secondary)
            }
            .buttonStyle(.borderless)
            .help(item.read ? "Mark as unread" : "Mark as read")

            VStack(alignment: .leading, spacing: 3) {
                Text(item.title)
                    .font(Palette.titleFont(16))
                    .strikethrough(item.read, color: .secondary)
                    .foregroundStyle(item.read ? Palette.authors : (hoveringTitle ? Color.accentColor : Palette.title))
                    .underline(hoveringTitle && !item.read, color: .accentColor)
                    .pointerStyle(.link)
                    .onHover { hoveringTitle = $0 }
                    .onTapGesture { openWindow(id: "reader", value: item.id) }
                    .help("Open the PDF")
                HStack(spacing: 6) {
                    Text(item.journal.uppercased())
                        .font(.caption.weight(.bold))
                        .foregroundStyle((paper?.journal.accent ?? .secondary).opacity(item.read ? 0.5 : 1))
                    Text(Library.shortDate(item.date) ?? item.date).font(.caption).foregroundStyle(.secondary)
                    if let paper, library.readableFile(for: paper) == nil {
                        Text("No PDF yet").font(.caption).foregroundStyle(.orange)
                    }
                }
                if let paper, !item.read {
                    if let mine = library.noteSummary(for: paper) {
                        UserSummaryView(text: mine, lineLimit: 3).padding(.top, 3)
                    }
                    let abstract = library.summary(for: paper).text
                    if !abstract.isEmpty {
                        // A few lines of the abstract; click to show all of it.
                        Text(abstract)
                            .font(.system(size: 12.5))
                            .foregroundStyle(Palette.abstract)
                            .lineSpacing(2)
                            .lineLimit(abstractExpanded ? nil : 3)
                            .fixedSize(horizontal: false, vertical: true)
                            .frame(maxWidth: Palette.abstractWidth, alignment: .leading)
                            .contentShape(Rectangle())
                            .onTapGesture { abstractExpanded.toggle() }
                            .help(abstractExpanded ? "Show less" : "Show the whole abstract")
                            .padding(.top, 2)
                    }
                }
            }
            Spacer(minLength: 0)
            if let paper {
                ZStack { Color.clear; StatusIcon(paper: paper) }.frame(width: 24, height: 24)
            }
            Button { library.removeFromReadingList(item.id) } label: {
                Image(systemName: "xmark.circle").foregroundStyle(.secondary)
            }
            .buttonStyle(.borderless)
            .font(.title2)
            .help("Remove from the reading list (it stays in Collections)")
        }
        .padding(.vertical, 4)
        .opacity(item.read ? 0.6 : 1)
    }
}

/// Collections: add to / take off the reading list.
struct ReadingListButton: View {
    @Environment(Library.self) private var library
    @Environment(\.rowHovered) private var hovered
    let paper: Paper

    var body: some View {
        let on = library.isOnReadingList(paper)
        Button { library.toggleReadingListed(paper) } label: {
            Image(systemName: on ? "text.badge.checkmark" : "text.badge.plus")
                .foregroundStyle(on ? Color.red : Palette.abstract)
        }
        .quietAction(active: on, hovered: hovered)
        .help(on ? "On your reading list. Click to take it off." : "Add to My reading list")
    }
}
