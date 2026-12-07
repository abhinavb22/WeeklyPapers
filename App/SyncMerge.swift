import Foundation

/// The bookkeeping behind syncing two or more Macs through the user's folder (see FolderSync.swift).
/// Foundation only, so it can be tested on its own.
///
/// The app's private state (Collections, labels, reading list, Come back later / Dismissed, settings)
/// is flattened into keys such as "c|<paper id>" or "s|topics", each with a value string. Every key
/// carries when it last changed and on which Mac. Each Mac writes the whole table to its own file and
/// only reads the others', so the cloud service never sees two Macs writing the same file. Merging
/// keeps the newest value of each key (a deletion is a value too), so all Macs end up the same.
struct SyncEntry: Codable, Equatable {
    var v: String?    // nil: deleted
    var t: Double     // seconds since 1970 (0 or -1 for values from before syncing started)
    var d: String     // the Mac that made the change (breaks ties)
}

/// What one Mac writes to <folder>/.weeklypapers/sync/<device id>.json.
struct SyncDeviceFile: Codable {
    var format = 1
    var device: String
    var name: String          // "Abhinav's iMac", shown in Settings
    var updated: Double       // when this Mac last changed something
    var entries: [String: SyncEntry]
}

enum SyncMerge {
    /// a beats b: newer, or on a tie the larger device id (any fixed rule works, as long as every Mac uses it).
    static func wins(_ a: SyncEntry, over b: SyncEntry) -> Bool {
        a.t != b.t ? a.t > b.t : a.d > b.d
    }

    /// Records this Mac's current state in the table: new or changed values get `time`, keys that
    /// disappeared become deletions. Returns whether anything changed.
    @discardableResult
    static func stamp(_ local: [String: String], into table: inout [String: SyncEntry], time: Double, device: String) -> Bool {
        var changed = false
        for (k, v) in local {
            if let old = table[k]?.v, same(old, v) { continue }
            table[k] = SyncEntry(v: v, t: time, d: device)
            changed = true
        }
        for (k, e) in table where e.v != nil && local[k] == nil {
            table[k] = SyncEntry(v: nil, t: time, d: device)
            changed = true
        }
        return changed
    }

    /// The newest entry of every key across the tables.
    static func merge(_ base: [String: SyncEntry], with others: [[String: SyncEntry]]) -> [String: SyncEntry] {
        var out = base
        for table in others {
            for (k, e) in table {
                if let cur = out[k], !wins(e, over: cur) { continue }
                out[k] = e
            }
        }
        return out
    }

    /// Keys whose value differs between two tables (what applying `new` would change).
    static func valueChanges(from old: [String: SyncEntry], to new: [String: SyncEntry]) -> Set<String> {
        var keys = Set<String>()
        for (k, e) in new where !sameOptional(old[k]?.v, e.v) { keys.insert(k) }
        for (k, e) in old where e.v != nil && new[k] == nil { keys.insert(k) }
        return keys
    }

    // MARK: Comparing values

    /// Equal values, ignoring differences that don't mean anything. Settings stored as JSON ("j:")
    /// are compared with keys sorted and lists of plain values sorted: Swift writes a Set in a
    /// different order in every run, and that mustn't look like a change.
    static func same(_ a: String, _ b: String) -> Bool {
        if a == b { return true }
        guard a.hasPrefix("j:"), b.hasPrefix("j:") else { return false }
        return canonicalJSON(String(a.dropFirst(2))) == canonicalJSON(String(b.dropFirst(2)))
    }

    static func sameOptional(_ a: String?, _ b: String?) -> Bool {
        switch (a, b) {
        case (nil, nil): true
        case let (a?, b?): same(a, b)
        default: false
        }
    }

    static func canonicalJSON(_ s: String) -> String? {
        guard let obj = try? JSONSerialization.jsonObject(with: Data(s.utf8), options: [.fragmentsAllowed]) else { return nil }
        let normal = normalise(obj)
        guard let data = try? JSONSerialization.data(withJSONObject: normal, options: [.sortedKeys, .fragmentsAllowed]) else { return nil }
        return String(data: data, encoding: .utf8)
    }

    private static func normalise(_ obj: Any) -> Any {
        if let dict = obj as? [String: Any] { return dict.mapValues(normalise) }
        if let array = obj as? [Any] {
            let items = array.map(normalise)
            // Lists of plain values (sets of ids, journal names…) compare in any order.
            if items.allSatisfy({ $0 is String }) { return (items as! [String]).sorted() }
            if items.allSatisfy({ $0 is NSNumber }) { return (items as! [NSNumber]).sorted { $0.doubleValue < $1.doubleValue } }
            return items
        }
        return obj
    }
}
