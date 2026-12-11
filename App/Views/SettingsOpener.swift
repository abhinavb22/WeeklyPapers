import SwiftUI

extension Notification.Name {
    /// iPad: show Settings (a sheet over the main window). The tab is set through `SettingsTab.key` first.
    static let showSettings = Notification.Name("WeeklyPapersShowSettings")
}

/// Opens Settings, optionally at a tab: the Settings window on the Mac, a sheet on iPad.
struct SettingsButton<Label: View>: View {
    var tab: SettingsTab? = nil
    @ViewBuilder let label: () -> Label
    @AppStorage(SettingsTab.key) private var settingsTab = SettingsTab.data
    #if os(macOS)
    @Environment(\.openSettings) private var openSettings
    #endif

    var body: some View {
        #if os(macOS)
        if tab == nil {
            SettingsLink(label: label)
        } else {
            Button(action: open, label: label)
        }
        #else
        Button(action: open, label: label)
        #endif
    }

    private func open() {
        if let tab { settingsTab = tab }
        #if os(macOS)
        openSettings()
        #else
        NotificationCenter.default.post(name: .showSettings, object: nil)
        #endif
    }
}

/// The opener as a property, for views that open Settings from code (e.g. a closure).
struct SettingsOpener: DynamicProperty {
    @AppStorage(SettingsTab.key) private var settingsTab = SettingsTab.data
    #if os(macOS)
    @Environment(\.openSettings) private var openSettings
    #endif

    func callAsFunction(_ tab: SettingsTab? = nil) {
        if let tab { settingsTab = tab }
        #if os(macOS)
        openSettings()
        #else
        NotificationCenter.default.post(name: .showSettings, object: nil)
        #endif
    }
}

#if os(iOS)
/// Settings as an iPad sheet: the same tabs as the Mac's Settings window, with Done.
struct SettingsSheet: View {
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        NavigationStack {
            SettingsView()
                .navigationTitle("Settings")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
    }
}
#endif
