import Foundation

/// When each source is checked. Nothing goes online at launch unless a slot has passed since that
/// source was last fetched (so a slot missed while the app was closed is caught up once).
///   • Nature and Cell: Wednesday 12:00 and 18:00
///   • Science: Thursday 12:00 and 18:00
///   • PubMed, bioRxiv and People: Sunday 09:00, for the previous week (Sunday–Saturday)
/// A failed check is retried at most once an hour until it works or the next slot comes.
enum UpdateSchedule {
    static let people = "people"

    /// (weekday, hour) slots, with Sunday = 1 … Saturday = 7.
    static func slots(_ source: String) -> [(weekday: Int, hour: Int)] {
        switch source {
        case JournalID.nature.rawValue, JournalID.cell.rawValue: [(4, 12), (4, 18)]
        case JournalID.science.rawValue: [(5, 12), (5, 18)]
        default: [(1, 9)]   // pubmed, biorxiv, people
        }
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
