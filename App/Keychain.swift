import Foundation
import Security

/// Minimal Keychain storage for the API key and the saved school session.
enum Keychain {
    private static let service = "com.weeklypapers.app"

    private static func base(_ account: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: service,
         kSecAttrAccount as String: account]
    }

    static func readData(_ account: String) -> Data? {
        var query = base(account)
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess else { return nil }
        return item as? Data
    }

    /// Replaces the stored value; `nil` deletes it.
    static func writeData(_ data: Data?, for account: String) {
        SecItemDelete(base(account) as CFDictionary)
        guard let data, !data.isEmpty else { return }
        var add = base(account)
        add[kSecValueData as String] = data
        add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(add as CFDictionary, nil)
    }

    static func read(_ account: String) -> String? {
        readData(account).flatMap { String(data: $0, encoding: .utf8) }
    }

    static func write(_ value: String, for account: String) {
        writeData(value.isEmpty ? nil : Data(value.utf8), for: account)
    }
}
