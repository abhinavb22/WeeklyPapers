// The Mac app's side of syncing, for sync.test.ts: compiled with its own SyncMerge.swift and models.
//   cases <cases.json>                      runs the shared cases
//   mac <folder> <device> <state> <edits>   does what Library.syncNow does, with edits made on that Mac: {key: value or null}
import Foundation

struct CollectedRecord: Codable { var paper: Paper; var added: Date? }
struct ReadingRecord: Codable { var item: ReadingItem; var pos: Int }
struct Ledger: Codable { var entries: [String: SyncEntry] = [:] }

let encoder = JSONEncoder(), decoder = JSONDecoder()
encoder.outputFormatting = [.sortedKeys]
func text<T: Encodable>(_ x: T) -> String { String(data: try! encoder.encode(x), encoding: .utf8)! }
func again<T: Codable>(_ type: T.Type, _ v: String) -> String? { (try? decoder.decode(type, from: Data(v.utf8))).map(text) }

/// A value once the app has read it and written it again; nil when it can't read it.
func respelled(_ key: String, _ v: String) -> String? {
    switch key.prefix(while: { $0 != "|" }) {
    case "c": again(CollectedRecord.self, v)
    case "tl": again(Paper.self, v)
    case "r": again(ReadingRecord.self, v)
    case "x": Double(v).map { String(Date(timeIntervalSinceReferenceDate: $0).timeIntervalSinceReferenceDate) }
    case "s":
        switch key {
        case "s|topics": again([TopicGroup].self, String(v.dropFirst(2))).map { "j:" + $0 }
        case "s|people": again([Person].self, String(v.dropFirst(2))).map { "j:" + $0 }
        case "s|enabledJournals": again(Set<JournalID>.self, String(v.dropFirst(2))).map { "j:" + $0 }
        default: v
        }
    default: v
    }
}

struct Cases: Decodable {
    struct Merge: Decodable { var tables: [[String: SyncEntry]] }
    struct Stamp: Decodable { var local: [String: String]; var table: [String: SyncEntry]; var time: Double }
    struct Same: Decodable {
        var a: String?, b: String?
        init(from d: Decoder) throws { var c = try d.unkeyedContainer(); a = try c.decodeIfPresent(String.self); b = try c.decodeIfPresent(String.self) }
    }
    var same: [Same]; var merge: [Merge]; var stamp: [Stamp]
}
struct Results: Encodable {
    struct Merged: Encodable { var table: [String: SyncEntry]; var changes: [String] }
    struct Stamped: Encodable { var table: [String: SyncEntry]; var changed: Bool }
    var same: [Bool], merge: [Merged], stamp: [Stamped]
}

let arguments = CommandLine.arguments
let files = FileManager.default
if arguments[1] == "cases" {
    let cases = try decoder.decode(Cases.self, from: Data(contentsOf: URL(fileURLWithPath: arguments[2])))
    print(text(Results(
        same: cases.same.map { SyncMerge.sameOptional($0.a, $0.b) },
        merge: cases.merge.map {
            let merged = SyncMerge.merge($0.tables[0], with: Array($0.tables.dropFirst()))
            return .init(table: merged, changes: SyncMerge.valueChanges(from: $0.tables[0], to: merged).sorted())
        },
        stamp: cases.stamp.map {
            var table = $0.table
            let changed = SyncMerge.stamp($0.local, into: &table, time: $0.time, device: "ME")
            return .init(table: table, changed: changed)
        })))
} else {
    let folder = URL(fileURLWithPath: arguments[2]).appendingPathComponent(".weeklypapers/sync"), device = arguments[3], state = URL(fileURLWithPath: arguments[4])
    let edits = try JSONSerialization.jsonObject(with: Data(arguments[5].utf8)) as! [String: Any]
    try files.createDirectory(at: folder, withIntermediateDirectories: true)
    let saved = try? decoder.decode(Ledger.self, from: Data(contentsOf: state))
    var ledger = saved ?? Ledger()
    var local: [String: String] = [:]
    for (k, e) in ledger.entries { if let v = e.v { local[k] = respelled(k, v) } }
    for (k, v) in edits { local[k] = v as? String }
    let peers = try files.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil).filter { $0.pathExtension == "json" && $0.lastPathComponent != "\(device).json" }
        .map { try decoder.decode(SyncDeviceFile.self, from: Data(contentsOf: $0)) }
    let before = ledger.entries
    let time = saved == nil ? (peers.isEmpty ? 0 : -1) : Date().timeIntervalSince1970
    SyncMerge.stamp(local, into: &ledger.entries, time: time, device: device)
    let stamped = ledger.entries.filter { before[$0.key] != $0.value }.keys.sorted()
    ledger.entries = SyncMerge.merge(ledger.entries, with: peers.map(\.entries))
    // What the app can't read isn't in its state, so it counts as deleted the next time.
    try Data(text(ledger).utf8).write(to: state)
    try Data(text(SyncDeviceFile(device: device, name: "Test Mac", updated: Date().timeIntervalSince1970, entries: ledger.entries)).utf8).write(to: folder.appendingPathComponent("\(device).json"))
    print(text(stamped))
}
