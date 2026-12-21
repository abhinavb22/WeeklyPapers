import Foundation

/// ✕ (dismiss) and ? (come back later) on papers in journal and topic lists.
/// Stored in Application Support/triage.json. A paper is in at most one of the two.
extension Library {
    private struct TriageFile: Codable {
        var later: [Paper] = []
        var dismissed: [String] = []
        var restored: [String]? = nil   // optional: older files don't have it
    }

    private var triageURL: URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!
            .appendingPathComponent("triage.json")
    }

    func loadTriage() {
        guard let data = try? Data(contentsOf: triageURL),
              let t = try? JSONDecoder().decode(TriageFile.self, from: data) else { return }
        laterPapers = Dictionary(t.later.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        dismissedIDs = Set(t.dismissed)
        restoredIDs = Set(t.restored ?? [])
    }

    func storeTriage() {
        let t = TriageFile(later: Array(laterPapers.values), dismissed: Array(dismissedIDs), restored: Array(restoredIDs))
        try? JSONEncoder().encode(t).write(to: triageURL, options: .atomic)
        scheduleBackup()
    }

    func isDismissed(_ p: Paper) -> Bool { dismissedIDs.contains(p.id) }
    func isLater(_ p: Paper) -> Bool { laterPapers[p.id] != nil }
    /// Skipped by the field filters but brought back with ↩.
    func isRestored(_ p: Paper) -> Bool { restoredIDs.contains(p.id) }

    /// ↩ on a paper the field filters skipped: show it normally again.
    func restore(_ p: Paper) {
        restoredIDs.insert(p.id)
        storeTriage()
        publishWidget()
    }

    func toggleDismissed(_ p: Paper) {
        if dismissedIDs.remove(p.id) == nil {
            dismissedIDs.insert(p.id)
            laterPapers[p.id] = nil
            restoredIDs.remove(p.id)
        }
        storeTriage()
        publishWidget()
    }

    func toggleLater(_ p: Paper) {
        if laterPapers.removeValue(forKey: p.id) == nil {
            laterPapers[p.id] = p
            dismissedIDs.remove(p.id)
        }
        storeTriage()
        publishWidget()
    }

    /// "Come back later" papers that belong in a journal's list (any week).
    func laterPapers(in journal: JournalID) -> [Paper] {
        laterPapers.values.filter { $0.journal == journal }.sorted { $0.date > $1.date }
    }

    /// "Come back later" papers that match a topic (any week).
    func laterPapers(matching topic: TopicGroup) -> [Paper] {
        laterPapers.values.filter { matches(topic, $0) }.sorted { $0.date > $1.date }
    }

    /// Forgets dismissals of papers that are no longer in any list (keeps the file small).
    func pruneDismissed() {
        let current = Set((papers + allPubmedPapers + allBioRxivPapers + allMedRxivPapers + allArXivPapers + peoplePapers).map(\.id))
        let kept = dismissedIDs.intersection(current)
        let keptRestored = restoredIDs.intersection(current)
        if kept != dismissedIDs || keptRestored != restoredIDs {
            dismissedIDs = kept; restoredIDs = keptRestored; storeTriage()
        }
    }
}
