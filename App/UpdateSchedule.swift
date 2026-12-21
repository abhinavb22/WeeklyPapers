import Foundation

/// When each source is checked. Nothing goes online at launch unless a slot has passed since that
/// source was last fetched (so a slot missed while the app was closed is caught up once).
///   • Nature and Cell: Wednesday 12:00 and 18:00
///   • Science: Thursday 12:00 and 18:00
///   • Other weekly journals: Wednesday 18:00 and Sunday 09:00; monthly journals: Sunday 09:00
///   • PubMed, bioRxiv, arXiv and People: Sunday 09:00, for the previous week (Sunday–Saturday)
/// A failed check is retried at most once an hour until it works or the next slot comes.
/// Each of these can be changed in Settings ▸ Data ▸ Update Times (stored under `customKey`).
enum UpdateSchedule {
    static let people = "people"
    /// UserDefaults key of the times set in Settings: [source: [Slot]], only for sources changed there.
    static let customKey = "updateSchedules"

    /// A weekly check time: weekday (Sunday = 1 … Saturday = 7) and hour (0–23).
    struct Slot: Codable, Hashable {
        var weekday: Int
        var hour: Int
    }

    /// bioRxiv, medRxiv and arXiv follow PubMed's times: all of them search the same "last week".
    static func scheduleKey(_ source: String) -> String {
        [JournalID.biorxiv, .medrxiv, .arxiv].map(\.rawValue).contains(source) ? JournalID.pubmed.rawValue : source
    }

    /// The times set in Settings, by schedule key.
    static func custom() -> [String: [Slot]] {
        guard let data = d.data(forKey: customKey) else { return [:] }
        return (try? JSONDecoder().decode([String: [Slot]].self, from: data)) ?? [:]
    }

    /// (weekday, hour) slots, with Sunday = 1 … Saturday = 7: the ones set in Settings, or the defaults.
    static func slots(_ source: String) -> [(weekday: Int, hour: Int)] {
        let custom = custom()[scheduleKey(source)] ?? []
        return (custom.isEmpty ? defaultSlots(source) : custom).map { ($0.weekday, $0.hour) }
    }

    /// "Wed 12:00, Wed 18:00".
    static func describe(_ slots: [Slot]) -> String {
        let days = Calendar.current.shortWeekdaySymbols
        return slots.map { "\(days[($0.weekday - 1) % 7]) \(String(format: "%02d:00", $0.hour))" }.joined(separator: ", ")
    }

    /// The built-in times for a source.
    static func defaultSlots(_ source: String) -> [Slot] {
        let pairs: [(Int, Int)] = switch scheduleKey(source) {
        case JournalID.nature.rawValue, JournalID.cell.rawValue: [(4, 12), (4, 18)]
        case JournalID.science.rawValue: [(5, 12), (5, 18)]
        default:
            // Other weekly journals: Wednesday evening and Sunday morning; monthly ones and
            // pubmed, biorxiv, arxiv, people: Sunday morning.
            if let j = JournalID(rawValue: source), JournalID.issueJournals.contains(j), j.isWeekly { [(4, 18), (1, 9)] } else { [(1, 9)] }
        }
        return pairs.map { Slot(weekday: $0.0, hour: $0.1) }
    }

    /// The most recent slot at or before `now`.
    static func lastSlot(_ source: String, now: Date = .now) -> Date {
        let cal = Calendar.current
        var best = Date.distantPast
        for back in 0...7 {
            let day = cal.date(byAdding: .day, value: -back, to: cal.startOfDay(for: now))!
            let weekday = cal.component(.weekday, from: day)
            for s in slots(source) where s.weekday == weekday {
                let t = cal.date(bySettingHour: s.hour, minute: 0, second: 0, of: day)!
                if t <= now, t > best { best = t }
            }
        }
        return best
    }

    // MARK: Bookkeeping (UserDefaults)

    private static let d = UserDefaults.standard

    static func lastFetch(_ source: String) -> Date? {
        if let date = d.object(forKey: "lastFetch.\(source)") as? Date { return date }
        // Before this schedule existed: use the old timestamps so updating the app doesn't refetch everything.
        return d.object(forKey: source == people ? "lastPeopleLoad" : "lastRefresh") as? Date
    }

    static func markFetched(_ source: String) { d.set(Date.now, forKey: "lastFetch.\(source)") }
    static func markAttempted(_ source: String) { d.set(Date.now, forKey: "lastAttempt.\(source)") }

    /// A slot has passed since the last successful fetch (and no failed try in the last hour).
    static func isDue(_ source: String, now: Date = .now) -> Bool {
        let slot = lastSlot(source, now: now)
        guard (lastFetch(source) ?? .distantPast) < slot else { return false }
        if let tried = d.object(forKey: "lastAttempt.\(source)") as? Date, tried >= slot,
           now.timeIntervalSince(tried) < 3600 { return false }
        return true
    }

    /// "Last week" for PubMed and bioRxiv: the Sunday–Saturday before the latest Sunday slot.
    static func lastWeek(now: Date = .now) -> DateWindow {
        let cal = Calendar.current
        let sunday = cal.startOfDay(for: lastSlot(JournalID.pubmed.rawValue, now: now))
        return DateWindow(from: cal.date(byAdding: .day, value: -7, to: sunday)!,
                          to: cal.date(byAdding: .day, value: -1, to: sunday)!)
    }

    /// People: from shortly before the last People fetch up to today (new papers are added to the list).
    static func sinceLastPeopleFetch(now: Date = .now) -> DateWindow? {
        guard let last = lastFetch(people) else { return nil }
        let cal = Calendar.current
        return DateWindow(from: cal.date(byAdding: .day, value: -2, to: cal.startOfDay(for: last))!, to: now)
    }
}

/// An inclusive range of days for a search.
struct DateWindow {
    let from: Date
    let to: Date

    func strings(_ format: String) -> (from: String, to: String) {
        let f = DateFormatter(); f.locale = Locale(identifier: "en_US_POSIX"); f.dateFormat = format
        return (f.string(from: from), f.string(from: to))
    }
}
