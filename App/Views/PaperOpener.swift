import SwiftUI

/// What a reader shows: a paper's PDF, or one of its supplementary PDFs.
struct ReaderTarget: Hashable, Identifiable, Codable {
    var paperID: String
    var supplementPath: String? = nil
    var id: String { paperID + "|" + (supplementPath ?? "") }
}

/// Opens a paper (or a supplementary PDF) for reading: in its own window on the Mac, full screen
/// over the main window on iPad. Use `@Environment(\.openPaper)` instead of `openWindow(id: "reader")`.
struct OpenPaperAction {
    var handler: (ReaderTarget) -> Void = { _ in }
    func callAsFunction(_ paperID: String) { handler(ReaderTarget(paperID: paperID)) }
    func callAsFunction(_ target: ReaderTarget) { handler(target) }
}

extension EnvironmentValues {
    @Entry var openPaper = OpenPaperAction()
}

#if os(iOS)
/// iPad: the paper being read, shown full screen over the main window (set by `openPaper`).
@Observable final class ReaderPresenter {
    static let shared = ReaderPresenter()
    var target: ReaderTarget?
}
#endif

private struct PaperOpenerModifier: ViewModifier {
    @Environment(\.openWindow) private var openWindow

    func body(content: Content) -> some View {
        content.environment(\.openPaper, OpenPaperAction { target in
            #if os(macOS)
            if let path = target.supplementPath {
                openWindow(id: "supplement", value: SupplementTarget(paperID: target.paperID, path: path))
            } else {
                openWindow(id: "reader", value: target.paperID)
            }
            #else
            ReaderPresenter.shared.target = target
            #endif
        })
    }
}

extension View {
    /// Gives this scene's views an `openPaper` that opens readers the platform's way.
    func paperOpener() -> some View { modifier(PaperOpenerModifier()) }
}
