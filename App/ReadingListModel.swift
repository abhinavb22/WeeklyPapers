import Foundation
import WidgetKit

/// "My reading list": papers from Collections in the order you want to read them, each with a
/// tick for "read". Stored in the App Group container (Shared/ReadingList.swift) so the widget
/// can show the top 5 unread and tick them off too.
extension Library {

    /// Re-reads the list from disk (the widget may have ticked something).
    func loadReadingList() {
        let items = ReadingList.load()
        if items != readingList { readingList = items }
        if !collected.isEmpty { syncReadingListLabels() }   // fills in labels for the widget (older lists have none)
    }

    func storeReadingList() {
        for i in readingList.indices { readingList[i].labels = currentLabels(readingList[i].id) }
        ReadingList.save(readingList)
        ReadingList.saveLabels(labels)
        WidgetCenter.shared.reloadTimelines(ofKind: ReadingList.widgetKind)
        scheduleBackup()
    }

    private func currentLabels(_ id: String) -> [String] {
        // With the groups they are in, so picking a group in the widget shows everything inside it.
        Self.sortedLabels(collected[id].map { labels(of: $0) } ?? [])
    }

    /// Labels changed in Collections: copy them to the reading list (and the widget) if anything differs.
    func syncReadingListLabels() {
        let changed = readingList.contains { ($0.labels ?? []) != currentLabels($0.id) } || ReadingList.loadLabels() != labels
        if changed { storeReadingList() }
    }

    var unreadReading: [ReadingItem] { readingList.filter { !$0.read } }
    var finishedReading: [ReadingItem] { readingList.filter(\.read) }

    func isOnReadingList(_ p: Paper) -> Bool {
        let id = collectedVersion(of: p)?.id ?? p.id
        return readingList.contains { $0.id == id }
    }

    /// Adds a paper (from Collections) to the end of the unread part of the list.
    func addToReadingList(_ p: Paper) {
        let p = collectedVersion(of: p) ?? p
        guard !readingList.contains(where: { $0.id == p.id }) else { return }
        let item = ReadingItem(id: p.id, title: p.title, journal: p.displayJournal, date: p.date)
        let firstRead = readingList.firstIndex(where: \.read) ?? readingList.endIndex
        readingList.insert(item, at: firstRead)
        storeReadingList()
    }

    func removeFromReadingList(_ id: String) {
        readingList.removeAll { $0.id == id }
        storeReadingList()
    }

    func toggleReadingListed(_ p: Paper) {
        let id = collectedVersion(of: p)?.id ?? p.id
        if readingList.contains(where: { $0.id == id }) { removeFromReadingList(id) } else { addToReadingList(p) }
    }

    /// Ticks a paper as read (it moves down to "Read") or back to unread (to the end of "To read").
    func toggleRead(_ id: String) {
        guard let i = readingList.firstIndex(where: { $0.id == id }) else { return }
        var item = readingList.remove(at: i)
        item.read.toggle()
        if item.read {
            readingList.append(item)
        } else {
            let firstRead = readingList.firstIndex(where: \.read) ?? readingList.endIndex
            readingList.insert(item, at: firstRead)
        }
        storeReadingList()
    }

    /// Drag to reorder within "To read" (offsets are positions among the unread papers).
    func moveUnread(from source: IndexSet, to destination: Int) {
        var unread = unreadReading
        unread.move(fromOffsets: source, toOffset: destination)
        readingList = unread + finishedReading
        storeReadingList()
    }

    func moveToTop(_ id: String) {
        guard let i = readingList.firstIndex(where: { $0.id == id }) else { return }
        var item = readingList.remove(at: i)
        item.read = false
        readingList.insert(item, at: 0)
        storeReadingList()
    }

    func clearFinishedReading() {
        readingList.removeAll(where: \.read)
        storeReadingList()
    }
}
