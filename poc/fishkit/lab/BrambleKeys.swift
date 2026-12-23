import Foundation
import LocalAuthentication
import Security

// F16: Bramble's local unlock keys — the port of NSH's bramble_touch_id.m
// without Rust. The credential contract matches bramble_touch_id.js: a local
// key is a base64 36-byte id whose first four bytes are "SFT1" plus a
// base64 32-byte salt, and the released value is a base64 32-byte secret.
// NSH prefers LARightStore and falls back to LAContext + the login keychain
// when the build lacks the Data Protection entitlement; the FishKit builds
// are ad-hoc signed, so the fallback is the path this file ports as primary.
// The authorizer and the secret store are injected so headless probes can
// exercise enroll, open, cancel and validation without biometrics.
struct BrambleKeyEntry: Equatable {
    var id: String
    var salt: String
}

protocol BrambleSecretStore {
    /// Persists the secret under the identifier's service/account key.
    func save(id: String, secret: Data) throws
    /// Reads the stored secret, or nil when nothing is stored there.
    func load(id: String) throws -> Data?
    /// Whether a secret is stored for the identifier.
    func contains(id: String) -> Bool
}

/// The login keychain, matching NSH's keychainQuery (service
/// com.pylotlight.surffish.bramble.v1, account per credential id).
struct BrambleKeychainStore: BrambleSecretStore {
    static let service = "com.pylotlight.surffish.bramble.v1"

    private func query(id: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: Self.service,
         kSecAttrAccount as String: id]
    }

    func save(id: String, secret: Data) throws {
        var attrs = query(id: id)
        attrs[kSecValueData as String] = secret
        attrs[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        let status = SecItemAdd(attrs as CFDictionary, nil)
        if status == errSecDuplicateItem {
            let update = SecItemUpdate(query(id: id) as CFDictionary,
                                       [kSecValueData as String: secret] as CFDictionary)
            guard update == errSecSuccess else { throw BrambleKeyError.saveFailed }
        } else {
            guard status == errSecSuccess else { throw BrambleKeyError.saveFailed }
        }
    }

    func load(id: String) throws -> Data? {
        var attrs = query(id: id)
        attrs[kSecReturnData as String] = true
        attrs[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        let status = SecItemCopyMatching(attrs as CFDictionary, &result)
        guard status == errSecSuccess else { return nil }
        guard let data = result as? Data, data.count == 32 else { return nil }
        return data
    }

    func contains(id: String) -> Bool {
        var attrs = query(id: id)
        attrs[kSecReturnAttributes as String] = true
        attrs[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        return SecItemCopyMatching(attrs as CFDictionary, &result) == errSecSuccess
    }
}

enum BrambleKeyError: Error { case saveFailed }

/// The ported `SurffishBrambleTouchID` handler: validates the message, then
/// enrolls (fresh SFT1 key + secret) or opens (first entry whose secret is
/// stored), each behind the injected authorizer. Replies are the
/// {id, value} / {error} dicts bramble_touch_id.js expects. MainActor like
/// the hosts that call it: the Touch ID sheet is a main-thread ceremony.
@MainActor
final class BrambleKeys {
    /// Biometric gate; NSH's LAContext evaluatePolicy. Probes inject a script.
    var authorize: (@MainActor (String) async -> Bool)? = nil
    var store: BrambleSecretStore = BrambleKeychainStore()

    /// The injected gate, falling back to the default LAContext ceremony.
    private func gate(_ reason: String) async -> Bool {
        if let authorize { return await authorize(reason) }
        return await Self.biometric(reason)
    }

    /// The default LAContext gate when no seam is injected.
    static func biometric(_ reason: String) async -> Bool {
        let context = LAContext()
        var policyError: NSError?
        guard context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics,
                                        error: &policyError) else { return false }
        return await withCheckedContinuation { continuation in
            context.evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics,
                                   localizedReason: reason) { success, _ in
                continuation.resume(returning: success)
            }
        }
    }

    private static let prefix = Data([83, 70, 84, 49]) // SFT1

    private static func decoded(_ value: Any?, size: Int) -> Data? {
        guard let string = value as? String, string.count <= 64,
              let data = Data(base64Encoded: string), data.count == size else { return nil }
        return data
    }

    private static func account(id: String, salt: String) -> String {
        "com.pylotlight.surffish.bramble.v1.\(id).\(salt)"
    }

    /// Handles one `com.pylotlight.surffish.touchid` message dict.
    func handle(_ message: [String: Any]) async -> [String: Any] {
        guard let rawEntries = message["entries"] as? [[String: Any]],
              !rawEntries.isEmpty, rawEntries.count <= 8 else {
            return ["error": "Invalid Bramble key request."]
        }
        let enrolling = (message["operation"] as? String) == "enroll"
        let opening = (message["operation"] as? String) == "open"
        guard enrolling || opening, !(enrolling && rawEntries.count != 1) else {
            return ["error": "Invalid Bramble key request."]
        }
        var entries: [BrambleKeyEntry] = []
        for raw in rawEntries {
            guard let salt = Self.decoded(raw["salt"], size: 32) else {
                return ["error": "Invalid Bramble slot."]
            }
            let id = raw["id"] as? String ?? ""
            if enrolling {
                guard id.isEmpty else { return ["error": "Invalid Bramble key identifier."] }
            } else {
                guard let data = Self.decoded(id, size: 36),
                      data.prefix(4) == Self.prefix else {
                    return ["error": "Invalid Bramble key identifier."]
                }
            }
            entries.append(BrambleKeyEntry(id: id, salt: salt.base64EncodedString()))
        }
        let reason = enrolling ? "Add a local Touch ID key for Bramble in Surffish"
                               : "Unlock Bramble in Surffish"
        if enrolling {
            var keyID = Self.prefix
            keyID.append(Data((0..<32).map { _ in UInt8.random(in: 0...255) }))
            let secret = Data((0..<32).map { _ in UInt8.random(in: 0...255) })
            let account = Self.account(id: keyID.base64EncodedString(), salt: entries[0].salt)
            guard await gate(reason), (try? store.save(id: account, secret: secret)) != nil else {
                return ["error": "Touch ID was cancelled or unavailable. Use your master password."]
            }
            return ["id": keyID.base64EncodedString(), "value": secret.base64EncodedString()]
        }
        for entry in entries {
            let account = Self.account(id: entry.id, salt: entry.salt)
            guard store.contains(id: account),
                  let secret = try? store.load(id: account),
                  secret.count == 32 else { continue }
            guard await gate(reason) else {
                return ["error": "Touch ID was cancelled or unavailable. Use your master password."]
            }
            return ["id": entry.id, "value": secret.base64EncodedString()]
        }
        return ["error": "No matching local key available. Use your master password."]
    }
}