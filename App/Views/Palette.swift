import SwiftUI
#if os(macOS)
import AppKit
#else
import UIKit
#endif

/// The app's reading palette. Dark mode uses a faint cool "slate ink" instead of neutral grey, and
/// three clearly separated text levels (title → abstract → authors). Light mode has matching values.
enum Palette {
    /// A colour that follows light/dark mode.
    static func adaptive(light: UInt32, dark: UInt32) -> Color {
        #if os(macOS)
        #if os(macOS)
        Color(nsColor: NSColor(name: nil) { appearance in
            let isDark = appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
            return NSColor(hex: isDark ? dark : light)
        })
        #else
        Color(uiColor: UIColor { traits in UIColor(hex: traits.userInterfaceStyle == .dark ? dark : light) })
        #endif
        #else
        Color(uiColor: UIColor { traits in UIColor(hex: traits.userInterfaceStyle == .dark ? dark : light) })
        #endif
    }

    // Text hierarchy: read title first, abstract second, authors last.
    static let title    = adaptive(light: 0x1A1D24, dark: 0xECEEF2)
    static let abstract = adaptive(light: 0x4A505C, dark: 0xA6ACB8)
    static let authors  = adaptive(light: 0x7A808C, dark: 0x727987)

    // Surfaces.
    static let page     = adaptive(light: 0xF7F8FA, dark: 0x1A1D24)
    static let rowHover = adaptive(light: 0xECEFF3, dark: 0x22262F)
    static let divider  = adaptive(light: 0xE2E5EA, dark: 0x2A2E37)

    // Neutral tags (topics, people, open access, article type): colour is kept for journals.
    static let tagFill  = adaptive(light: 0xE6E9EE, dark: 0x2A2E37)
    static let tagText  = adaptive(light: 0x4A505C, dark: 0xA6ACB8)

    /// Paper titles: Charter by default, or another serif chosen in Settings → Appearance.
    static func titleFont(_ size: CGFloat) -> Font {
        TitleFont(rawValue: UserDefaults.standard.string(forKey: TitleFont.key) ?? "")?.font(size) ?? TitleFont.charter.font(size)
    }

    /// Abstracts are capped at about 72 characters per line.
    static let abstractWidth: CGFloat = 560
}

/// Serif faces for paper titles, all built into macOS.
enum TitleFont: String, CaseIterable, Identifiable {
    case newYork, charter, iowan, georgia, baskerville
    static let key = "titleFont"
    var id: String { rawValue }

    var name: String {
        switch self {
        case .newYork: "New York"
        case .charter: "Charter"
        case .iowan: "Iowan Old Style"
        case .georgia: "Georgia"
        case .baskerville: "Baskerville"
        }
    }

    var note: String {
        switch self {
        case .newYork: "Apple's serif; medium weight"
        case .charter: "sturdy and very readable on screen"
        case .iowan: "warm, book-like"
        case .georgia: "classic screen serif"
        case .baskerville: "elegant, more traditional"
        }
    }

    func font(_ size: CGFloat) -> Font {
        switch self {
        case .newYork: .system(size: size, weight: .medium, design: .serif)
        case .charter: .custom("Charter", size: size + 1.5)   // a little larger, as preferred
        case .iowan: .custom("Iowan Old Style", size: size)
        case .georgia: .custom("Georgia", size: size)
        case .baskerville: .custom("Baskerville", size: size + 1)   // runs small
        }
    }
}

extension PlatformColor {
    convenience init(hex: UInt32, alpha: CGFloat = 1) {
        #if os(macOS)
        self.init(srgbRed: CGFloat((hex >> 16) & 0xFF) / 255, green: CGFloat((hex >> 8) & 0xFF) / 255,
                  blue: CGFloat(hex & 0xFF) / 255, alpha: alpha)
        #else
        self.init(red: CGFloat((hex >> 16) & 0xFF) / 255, green: CGFloat((hex >> 8) & 0xFF) / 255,
                  blue: CGFloat(hex & 0xFF) / 255, alpha: alpha)
        #endif
    }
}

/// Whether the pointer is over the current row: row actions are dimmed until then.
private struct RowHoveredKey: EnvironmentKey { static let defaultValue = true }
extension EnvironmentValues {
    var rowHovered: Bool {
        get { self[RowHoveredKey.self] }
        set { self[RowHoveredKey.self] = newValue }
    }
}

extension View {
    /// Row action styling: 40% until the row is hovered, full when hovered or when the action is "on".
    func quietAction(active: Bool, hovered: Bool) -> some View {
        opacity(active || hovered ? 1 : 0.4)
    }
}
