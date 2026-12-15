import Foundation
import Security

/// The watch's sign-in (the clinic site's cookies from the iPhone app) and
/// the last schedule it read, in a Keychain group the watch app and its
/// complication share.
enum WatchKeychain {
    private static let service = "com.zenpawsdvm.staff.watch"

    /// "TEAMID.com.zenpawsdvm.staff.watch", from the build's team prefix.
    private static var accessGroup: String? {
        guard let prefix = Bundle.main.object(forInfoDictionaryKey: "AppIdentifierPrefix") as? String,
              !prefix.isEmpty, !prefix.hasPrefix("$(") else { return nil }
        return prefix + service
    }

    private static func query(_ account: String) -> [String: Any] {
        var query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
        if let accessGroup { query[kSecAttrAccessGroup as String] = accessGroup }
        return query
    }

    static func write(_ data: Data?, account: String) {
        let base = query(account)
        SecItemDelete(base as CFDictionary)
        guard let data else { return }
        var add = base
        add[kSecValueData as String] = data
        add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(add as CFDictionary, nil)
    }

    static func read(account: String) -> Data? {
        var query = query(account)
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess else { return nil }
        return result as? Data
    }

    // MARK: Sign-in

    static func saveCookies(_ payload: [[String: Any]]) {
        let data = payload.isEmpty ? nil : try? JSONSerialization.data(withJSONObject: payload)
        write(data, account: "cookies")
        if payload.isEmpty { write(nil, account: "today") }
    }

    static func cookies() -> [HTTPCookie] {
        guard let data = read(account: "cookies"),
              let payload = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else { return [] }
        return parse(payload)
    }

    static func parse(_ payload: [[String: Any]]) -> [HTTPCookie] {
        let now = Date()
        return payload.compactMap { item in
            guard let name = item["name"] as? String,
                  let value = item["value"] as? String,
                  let domain = item["domain"] as? String else { return nil }
            var properties: [HTTPCookiePropertyKey: Any] = [
                .name: name, .value: value, .domain: domain,
                .path: (item["path"] as? String) ?? "/",
            ]
            if item["secure"] as? Bool == true { properties[.secure] = "TRUE" }
            if let expires = item["expires"] as? Double {
                let date = Date(timeIntervalSince1970: expires)
                if date < now { return nil }
                properties[.expires] = date
            }
            return HTTPCookie(properties: properties)
        }
    }

    // MARK: Last schedule read

    static func saveToday(_ day: WatchDay) {
        write(try? JSONEncoder().encode(day), account: "today")
    }

    static func today() -> WatchDay? {
        guard let data = read(account: "today") else { return nil }
        return try? JSONDecoder().decode(WatchDay.self, from: data)
    }
}
