// Between the Electron app and its widgets (../../Widget), for what only Swift can do: the storage they share and Apple
// Intelligence. The app (src/main/widgets.ts) starts it and closes its input to stop it.
// One JSON object a line. In: Command. Out: Event.
import Foundation

struct Command: Decodable {
    var snapshot: WidgetSnapshot?
    var rotationMinutes: Int?
    var reading: Reading?
    var summarize: Text?

    /// known: the read marks the app last knew. A tick made since then goes to the app first, so it isn't overwritten.
    struct Reading: Decodable { var items: [ReadingItem]; var labels: [String]; var known: [String: Bool] }
    struct Text: Decodable { var id: String; var title: String; var text: String }
}

struct Event: Encodable {
    /// At the start: why there are no AI summaries, if so.
    var ready: Bool?
    var noSummaries: String?
    /// The widget's read marks, by paper id.
    var read: [String: Bool]?
    var summary: Summary?
    /// A widget that has something new to show.
    var reload: String?
    struct Summary: Encodable { var id: String; var text: String? }
}

/// Tests use a folder of their own.
let test = ProcessInfo.processInfo.environment["WEEKLY_PAPERS_WIDGET_TEST"].map { URL(fileURLWithPath: $0, isDirectory: true) }
let store = test ?? AppGroup.containerURL
let readingFile = store.appendingPathComponent("reading-list.json"), labelsFile = store.appendingPathComponent("labels.json")
let queue = DispatchQueue(label: "widgets")

func send(_ event: Event) {
    guard let data = try? JSONEncoder().encode(event) else { return }
    FileHandle.standardOutput.write(data + Data("\n".utf8))
}
func readMarks() -> [String: Bool] {
    let items = (try? Data(contentsOf: readingFile)).flatMap { try? JSONDecoder().decode([ReadingItem].self, from: $0) } ?? []
    return Dictionary(items.map { ($0.id, $0.read) }, uniquingKeysWith: { a, _ in a })
}
func write<T: Encodable>(_ value: T, to url: URL) { try? JSONEncoder().encode(value).write(to: url, options: .atomic) }
func reload(_ kind: String) { send(Event(reload: kind)) }

var told: [String: Bool] = [:]
func tellMarks() {
    let marks = readMarks()
    if marks != told { told = marks; send(Event(read: marks)) }
}

func obey(_ command: Command) {
    if let minutes = command.rotationMinutes, test == nil { AppGroup.defaults.set(minutes, forKey: AppGroup.Key.rotationMinutes) }
    if let snapshot = command.snapshot { write(snapshot, to: store.appendingPathComponent("widget-snapshot.json")) }
    if command.snapshot != nil || command.rotationMinutes != nil { reload(AppGroup.widgetKind) }
    if let reading = command.reading {
        let marks = readMarks()
        if marks.contains(where: { id, read in reading.known[id].map { $0 != read } ?? false }) {
            told = marks
            send(Event(read: marks))   // the app takes them in, and sends the list again
        } else {
            told = Dictionary(reading.items.map { ($0.id, $0.read) }, uniquingKeysWith: { a, _ in a })
            write(reading.labels, to: labelsFile)
            write(reading.items, to: readingFile)
            reload(ReadingList.widgetKind)
        }
    }
    if let text = command.summarize {
        Task {
            let summary = try? await Summarizer.summarize(title: text.title, text: text.text)
            queue.async { send(Event(summary: .init(id: text.id, text: summary))) }
        }
    }
}

let folder = open(store.path, O_EVTONLY)
let watcher = DispatchSource.makeFileSystemObjectSource(fileDescriptor: folder, eventMask: .write, queue: queue)
watcher.setEventHandler { tellMarks() }
queue.async {
    told = readMarks()
    send(Event(ready: true, noSummaries: Summarizer.unavailableReason, read: told))
    if folder >= 0 { watcher.activate() }
}
Thread.detachNewThread {
    while let line = readLine() {
        guard let command = try? JSONDecoder().decode(Command.self, from: Data(line.utf8)) else { continue }
        queue.async { obey(command) }
    }
    queue.async { exit(0) }   // the app has quit; what it sent has been done
}
dispatchMain()
