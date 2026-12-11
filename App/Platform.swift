import SwiftUI
import UniformTypeIdentifiers
#if os(macOS)
import AppKit
typealias PlatformImage = NSImage
typealias PlatformColor = NSColor
typealias PlatformFont = NSFont
#else
import UIKit
typealias PlatformImage = UIImage
typealias PlatformColor = UIColor
typealias PlatformFont = UIFont
#endif

extension Image {
    init(platformImage: PlatformImage) {
        #if os(macOS)
        self.init(nsImage: platformImage)
        #else
        self.init(uiImage: platformImage)
        #endif
    }
}

extension Color {
    init(platformColor: PlatformColor) {
        #if os(macOS)
        self.init(nsColor: platformColor)
        #else
        self.init(uiColor: platformColor)
        #endif
    }
}

/// The few things the Mac and iPad do differently, so most files need no `#if`.
enum Platform {
    static var isMac: Bool {
        #if os(macOS)
        true
        #else
        false
        #endif
    }

    /// Copies text to the clipboard.
    static func copy(_ text: String) {
        #if os(macOS)
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(text, forType: .string)
        #else
        UIPasteboard.general.string = text
        #endif
    }

    /// Opens a link or file in the app the system picks.
    static func open(_ url: URL) {
        #if os(macOS)
        NSWorkspace.shared.open(url)
        #else
        UIApplication.shared.open(url)
        #endif
    }

    /// "Show in Finder". The iPad has no equivalent, so callers hide the button (`canReveal`).
    static var canReveal: Bool { isMac }
    static func reveal(_ urls: [URL]) {
        #if os(macOS)
        NSWorkspace.shared.activateFileViewerSelecting(urls)
        #endif
    }
    static func reveal(_ url: URL) { reveal([url]) }

    /// Posted when the app comes to the front (files may have changed elsewhere meanwhile).
    static var didBecomeActive: Notification.Name {
        #if os(macOS)
        NSApplication.didBecomeActiveNotification
        #else
        UIApplication.didBecomeActiveNotification
        #endif
    }

    /// This device's name, as shown to other devices in Settings → Sync.
    static var deviceName: String {
        #if os(macOS)
        Host.current().localizedName ?? "Mac"
        #else
        UIDevice.current.name
        #endif
    }

    /// Asks a question with buttons and returns the index of the one picked (the first is the default).
    @MainActor
    static func ask(_ title: String, _ message: String, buttons: [String]) async -> Int {
        #if os(macOS)
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = message
        for b in buttons { alert.addButton(withTitle: b) }
        return alert.runModal().rawValue - NSApplication.ModalResponse.alertFirstButtonReturn.rawValue
        #else
        guard let top = topViewController() else { return buttons.count - 1 }
        return await withCheckedContinuation { cont in
            let alert = UIAlertController(title: title, message: message, preferredStyle: .alert)
            for (i, b) in buttons.enumerated() {
                alert.addAction(UIAlertAction(title: b, style: i == buttons.count - 1 && buttons.count > 1 ? .cancel : .default) { _ in cont.resume(returning: i) })
            }
            top.present(alert, animated: true)
        }
        #endif
    }

    /// What this kind of device is called in messages ("Mac" / "iPad").
    static var deviceKind: String { isMac ? "Mac" : "iPad" }
}

extension PlatformFont {
    /// The same font made bold and/or italic.
    func adding(bold: Bool = false, italic: Bool = false) -> PlatformFont {
        #if os(macOS)
        var f = self
        if bold { f = NSFontManager.shared.convert(f, toHaveTrait: .boldFontMask) }
        if italic { f = NSFontManager.shared.convert(f, toHaveTrait: .italicFontMask) }
        return f
        #else
        var traits = fontDescriptor.symbolicTraits
        if bold { traits.insert(.traitBold) }
        if italic { traits.insert(.traitItalic) }
        guard let d = fontDescriptor.withSymbolicTraits(traits) else { return self }
        return UIFont(descriptor: d, size: pointSize)
        #endif
    }
}

// MARK: - Choosing files

extension Platform {
    /// Asks for files (and folders, if `folders`). On iPad the files come through a Files sheet; the URLs
    /// are security-scoped, so callers start/stop access around reading them (the copy helpers already do).
    @MainActor
    static func pickFiles(types: [UTType], multiple: Bool = false, folders: Bool = false,
                          message: String = "", prompt: String = "Choose") async -> [URL] {
        #if os(macOS)
        let panel = NSOpenPanel()
        panel.canChooseFiles = true
        panel.canChooseDirectories = folders
        panel.allowsMultipleSelection = multiple
        panel.allowedContentTypes = types
        panel.message = message
        panel.prompt = prompt
        return panel.runModal() == .OK ? panel.urls : []
        #else
        return await DocumentPicker.pick(types: folders ? types + [.folder] : types, multiple: multiple)
        #endif
    }

    /// Asks for a folder.
    @MainActor
    static func pickFolder(message: String = "", prompt: String = "Use Folder", start: URL? = nil) async -> URL? {
        #if os(macOS)
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.canCreateDirectories = true
        panel.prompt = prompt
        panel.message = message
        panel.directoryURL = start
        return panel.runModal() == .OK ? panel.url : nil
        #else
        return await DocumentPicker.pick(types: [.folder], multiple: false).first
        #endif
    }

    /// The app's icon (for the welcome page).
    static var appIcon: Image {
        #if os(macOS)
        Image(nsImage: NSApp.applicationIconImage)
        #else
        if let icons = Bundle.main.infoDictionary?["CFBundleIcons"] as? [String: Any],
           let primary = icons["CFBundlePrimaryIcon"] as? [String: Any],
           let name = (primary["CFBundleIconFiles"] as? [String])?.last, let img = UIImage(named: name) {
            return Image(uiImage: img)
        }
        return Image(systemName: "newspaper.fill")
        #endif
    }

    /// A small icon for a file (Finder's on the Mac; a symbol on iPad).
    static func fileIcon(_ url: URL) -> Image {
        #if os(macOS)
        Image(nsImage: NSWorkspace.shared.icon(forFile: url.path))
        #else
        let isDir = (try? url.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) ?? false
        let ext = url.pathExtension.lowercased()
        let name = isDir ? "folder.fill"
            : ext == "pdf" ? "doc.richtext.fill"
            : NotesAttachments.pictureTypes.contains(ext) ? "photo.fill"
            : ["xls", "xlsx", "csv", "tsv"].contains(ext) ? "tablecells.fill"
            : ["mp4", "mov", "avi"].contains(ext) ? "film.fill"
            : ["zip", "gz", "tar"].contains(ext) ? "doc.zipper"
            : "doc.fill"
        return Image(systemName: name)
        #endif
    }
}

#if os(iOS)
/// UIDocumentPickerViewController as an async call, presented over whatever is showing.
@MainActor
private final class DocumentPicker: NSObject, UIDocumentPickerDelegate {
    private var continuation: CheckedContinuation<[URL], Never>?
    private static var current: DocumentPicker?

    static func pick(types: [UTType], multiple: Bool) async -> [URL] {
        guard let top = Platform.topViewController() else { return [] }
        let picker = DocumentPicker()
        current = picker
        return await withCheckedContinuation { cont in
            picker.continuation = cont
            let vc = UIDocumentPickerViewController(forOpeningContentTypes: types, asCopy: false)
            vc.allowsMultipleSelection = multiple
            vc.delegate = picker
            top.present(vc, animated: true)
        }
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) { finish(urls) }
    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) { finish([]) }
    private func finish(_ urls: [URL]) {
        continuation?.resume(returning: urls)
        continuation = nil
        Self.current = nil
    }
}

extension Platform {
    /// Offers a file made by the app to be saved in Files (or sent elsewhere).
    @MainActor static func export(_ url: URL) async {
        guard let top = topViewController() else { return }
        let vc = UIDocumentPickerViewController(forExporting: [url], asCopy: true)
        top.present(vc, animated: true)
    }

    /// The view controller at the top of the frontmost window (to present alerts and pickers over).
    @MainActor static func topViewController() -> UIViewController? {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let scene = scenes.first { $0.activationState == .foregroundActive } ?? scenes.first
        guard var top = scene?.keyWindow?.rootViewController ?? scene?.windows.first?.rootViewController else { return nil }
        while let presented = top.presentedViewController { top = presented }
        return top
    }
}
#endif

extension View {
    /// The pointing-hand cursor over something clickable (Mac).
    @ViewBuilder func linkPointer() -> some View {
        #if os(macOS)
        pointerStyle(.link)
        #else
        self
        #endif
    }

    /// The window subtitle on the Mac (iPad navigation bars have none).
    @ViewBuilder func platformSubtitle(_ text: String) -> some View {
        #if os(macOS)
        navigationSubtitle(text)
        #else
        self
        #endif
    }

    /// Radio buttons on the Mac; an inline list of choices on iPad.
    @ViewBuilder func radioPicker() -> some View {
        #if os(macOS)
        pickerStyle(.radioGroup)
        #else
        pickerStyle(.inline)
        #endif
    }

    /// A text-only "link" button on the Mac; a borderless one on iPad.
    @ViewBuilder func linkButton() -> some View {
        #if os(macOS)
        buttonStyle(.link)
        #else
        buttonStyle(.borderless)
        #endif
    }

    /// The column-resize cursor (Mac).
    @ViewBuilder func columnResizePointer() -> some View {
        #if os(macOS)
        pointerStyle(.columnResize)
        #else
        self
        #endif
    }

    /// A menu that looks like a plain icon button (Mac; iPad menus already do).
    @ViewBuilder func borderlessMenu() -> some View {
        #if os(macOS)
        menuStyle(.borderlessButton)
        #else
        self
        #endif
    }

    /// A checkbox on the Mac; the standard switch on iPad.
    @ViewBuilder func checkboxToggle() -> some View {
        #if os(macOS)
        toggleStyle(.checkbox)
        #else
        self
        #endif
    }
}

extension PlatformColor {
    /// The window background (panes beside the PDF).
    static var appBackground: PlatformColor {
        #if os(macOS)
        .windowBackgroundColor
        #else
        .systemGroupedBackground
        #endif
    }
    /// A card on that background.
    static var cardBackground: PlatformColor {
        #if os(macOS)
        .textBackgroundColor
        #else
        .secondarySystemGroupedBackground
        #endif
    }
}
