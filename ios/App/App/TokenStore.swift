import Foundation
import Security

protocol TokenStore {
    /// Nil when there is no token. Throws when the Keychain can't say, which is not the same as signed out.
    func read() throws -> String?
    func save(_ token: String) throws
    func delete()
}

struct KeychainError: Error { let status: OSStatus }

/// Keeps the device's token in the Keychain: only on this phone, and only readable while it is unlocked.
/// Face ID guards the app's window and not this item, so a widget or share sheet can use it later.
struct KeychainTokenStore: TokenStore {
    /// One token per server, so a test build never sends the real one somewhere else.
    let site: Site

    private var item: [CFString: Any] {
        [
            kSecClass: kSecClassGenericPassword,
            kSecAttrService: "com.ttylerosborne.orchestra.device-token",
            kSecAttrAccount: site.base.absoluteString,
        ]
    }

    func read() throws -> String? {
        var query = item
        query[kSecReturnData] = true
        var found: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &found)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = found as? Data else { throw KeychainError(status: status) }
        return String(data: data, encoding: .utf8)
    }

    func save(_ token: String) throws {
        delete()
        var new = item
        new[kSecValueData] = Data(token.utf8)
        new[kSecAttrAccessible] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        let status = SecItemAdd(new as CFDictionary, nil)
        guard status == errSecSuccess else { throw KeychainError(status: status) }
    }

    func delete() {
        SecItemDelete(item as CFDictionary)
    }
}
