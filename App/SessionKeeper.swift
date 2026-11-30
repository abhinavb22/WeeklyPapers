import Foundation
import WebKit

/// Keeps the school sign-in across launches.
///
/// University logins (Shibboleth, EZproxy, …) mostly use session cookies, which the app's built-in
/// browser throws away when the app quits. This saves the browser's cookies to the Keychain whenever
/// they change and puts them back at launch. Only cookies are kept — never a password. The school's
/// server still decides when the session expires; a saved session older than 30 days is discarded.
@MainActor
final class SessionKeeper: NSObject, WKHTTPCookieStoreObserver {
    private static let account = "schoolSession"
    private static let maxAge: TimeInterval = 30 * 86400

    private var cookieStore: WKHTTPCookieStore { WKWebsiteDataStore.default().httpCookieStore }
    private var saveTask: Task<Void, Never>?
    /// Finishes once saved cookies are back in the browser; await before using cookies.
    private(set) var restoreTask: Task<Void, Never>?

    /// Called with the time the session was last saved (nil when nothing is saved).
    var onSavedAtChange: ((Date?) -> Void)?
    private(set) var savedAt: Date? { didSet { onSavedAtChange?(savedAt) } }

    override init() {
        super.init()
        restoreTask = Task {
            await restore()
            cookieStore.add(self)
        }
    }

    nonisolated func cookiesDidChange(in cookieStore: WKHTTPCookieStore) {
        Task { @MainActor in self.scheduleSave() }
    }

    /// Cookies change in bursts during a sign-in; save once things settle.
    private func scheduleSave() {
        saveTask?.cancel()
        saveTask = Task {
            try? await Task.sleep(for: .seconds(2))
            guard !Task.isCancelled else { return }
            await save()
        }
    }

    func save() async {
        let now = Date()
        let cookies = await cookieStore.allCookies().filter { ($0.expiresDate ?? .distantFuture) > now }
        guard !cookies.isEmpty else {
            Keychain.writeData(nil, for: Self.account)
            savedAt = nil
            return
        }
        let payload: [String: Any] = ["savedAt": now, "cookies": cookies.map(Self.plist)]
        guard let data = try? PropertyListSerialization.data(fromPropertyList: payload, format: .binary, options: 0) else { return }
        Keychain.writeData(data, for: Self.account)
        savedAt = now
    }

    private func restore() async {
        guard let data = Keychain.readData(Self.account),
              let payload = try? PropertyListSerialization.propertyList(from: data, format: nil) as? [String: Any],
              let saved = payload["savedAt"] as? Date,
              let list = payload["cookies"] as? [[String: Any]] else { return }
        guard Date().timeIntervalSince(saved) < Self.maxAge else {
            Keychain.writeData(nil, for: Self.account)
            return
        }
        let now = Date()
        for dict in list {
            guard let cookie = Self.cookie(from: dict), (cookie.expiresDate ?? .distantFuture) > now else { continue }
            await cookieStore.setCookie(cookie)
        }
        savedAt = saved
    }

    /// Signs out: clears the saved session and everything the built-in browser stored.
    func forget() async {
        saveTask?.cancel()
        cookieStore.remove(self)
        await WKWebsiteDataStore.default().removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast)
        Keychain.writeData(nil, for: Self.account)
        savedAt = nil
        cookieStore.add(self)
    }

    // MARK: Cookie ⇄ property list

    nonisolated static func plist(_ cookie: HTTPCookie) -> [String: Any] {
        var out: [String: Any] = [:]
        for (key, value) in cookie.properties ?? [:] {
            switch value {
            case let url as URL: out[key.rawValue] = url.absoluteString
            case is String, is Date, is NSNumber: out[key.rawValue] = value
            default: continue
            }
        }
        return out
    }

    nonisolated static func cookie(from dict: [String: Any]) -> HTTPCookie? {
        HTTPCookie(properties: Dictionary(uniqueKeysWithValues: dict.map { (HTTPCookiePropertyKey($0.key), $0.value) }))
    }
}
