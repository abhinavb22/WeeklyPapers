import SwiftUI

@main
struct WeeklyPapersApp: App {
    @State private var library = Library()

    var body: some Scene {
        #if os(macOS)
        macScenes
        #else
        WindowGroup {
            ContentView()
                .environment(library)
                .paperOpener()
        }
        .handlesExternalEvents(matching: ["open", "reading-list", "add"])
        .commands {
            CommandGroup(after: .newItem) {
                Button("Refresh Issue") { Task { await library.refresh() } }
                    .keyboardShortcut("r")
            }
        }
        #endif
    }

    #if os(macOS)
    @SceneBuilder private var macScenes: some Scene {
        Window("Weekly Papers", id: "main") {
            ContentView()
                .environment(library)
                .paperOpener()
        }
        .defaultSize(width: 1000, height: 720)
        .keyboardShortcut("1", modifiers: .command)   // Window → Weekly Papers (⌘1) reopens or brings it forward (⌘0 is the reader's Fit)
        .handlesExternalEvents(matching: ["open", "reading-list", "add"])
        .commands {
            CommandGroup(after: .newItem) {
                Button("Refresh Issue") { Task { await library.refresh() } }
                    .keyboardShortcut("r")
            }
            ReaderCommands()
            CitationCommands()
            HelpCommands()
        }

        WindowGroup("Paper", id: "reader", for: String.self) { $paperID in
            if let paperID {
                ReaderView(paperID: paperID)
                    .environment(library)
                    .paperOpener()
            }
        }
        .defaultSize(width: 1200, height: 1000)   // room for the notes half
        .handlesExternalEvents(matching: [])

        WindowGroup("Notes", id: "notes", for: String.self) { $paperID in
            if let paperID {
                DetachedNotesView(paperID: paperID)
                    .environment(library)
                    .paperOpener()
            }
        }
        .defaultSize(width: 640, height: 820)
        .handlesExternalEvents(matching: [])

        // A supplementary PDF in the full reader (highlights, comments, panes, the paper's notes).
        WindowGroup("Supplementary", id: "supplement", for: SupplementTarget.self) { $target in
            if let target {
                ReaderView(paperID: target.paperID, supplementPath: target.path)
                    .environment(library)
                    .paperOpener()
            }
        }
        .defaultSize(width: 1200, height: 1000)
        .handlesExternalEvents(matching: [])

        Window("Library Sign-in", id: "signin") {
            SignInView()
                .environment(library)
        }
        .defaultSize(width: 900, height: 800)
        .handlesExternalEvents(matching: [])

        Settings {
            SettingsView()
                .environment(library)
        }
    }
    #endif
}


#if os(macOS)
/// Menu bar "Citations" (between View and Window): the style the " button copies citations in.
struct CitationCommands: Commands {
    @AppStorage(CitationFormat.defaultKey) private var style = CitationFormat.nature

    var body: some Commands {
        CommandMenu("Citations") {
            Picker("Copy Citations As", selection: $style) {
                ForEach([CitationFormat.nature, .hhmi, .cell, .science, .apa, .nlm]) { Text($0.title).tag($0) }
                Divider()
                ForEach([CitationFormat.ris, .bibtex]) { Text($0.title).tag($0) }
            }
            .pickerStyle(.inline)
            Divider()
            Text("Click \u{201C} after a paper's title to copy its citation in this style.")
        }
    }
}


/// Help menu: the quick start again, and the full guide in Settings.
struct HelpCommands: Commands {
    @Environment(\.openSettings) private var openSettings
    @AppStorage(SettingsTab.key) private var settingsTab = SettingsTab.data

    var body: some Commands {
        CommandGroup(replacing: .help) {
            Button("Weekly Papers Quick Start") {
                NSApp.activate(ignoringOtherApps: true)
                NotificationCenter.default.post(name: .showQuickStart, object: nil)
            }
            Button("Weekly Papers Guide") {
                settingsTab = .guide
                openSettings()
            }
            .keyboardShortcut("?", modifiers: .command)
        }
    }
}
#endif
