import Foundation

// F17: the versioned FishKit settings store. One owner for every defaults
// key the browser hosts and FishStatus share, the schema version that gates
// the one-time NSH import, and the legacy-shape coercion NSH's older
// profiles need (String("true") flags and numeric strings — NSH's
// decodeFlag/decodeNumber). The wire format stays the legacy keys, so the
// hosts and FishStatus keep reading what they already read; the store owns
// defaults, validation ranges and the import. Pure logic: the NSH reader is
// injected, which keeps the import file- and backend-agnostic for probes.

enum FishSettings {
    // The schema gate: the import runs once, ever.
    static let schemaKey = "fishkit.settings.schema"
    static let currentSchema = 1

    static let shieldEnabledKey = "FishKitShieldEnabled"
    static let shieldExceptionsKey = "FishKitShieldExceptions"
    static let railPinnedKey = "railPinned"
    static let railWidthKey = "railWidth"
    static let zoomPrefix = "pageZoom."
    static let launchesKey = "fishkit.status.launches"

    // NSH's rail width is accepted only inside the same 164–350 pt window
    // the grip writes; anything else keeps the host default.
    static let railWidthRange = 164.0...350.0

    static func schema(_ defaults: UserDefaults) -> Int {
        defaults.integer(forKey: schemaKey)
    }

    static func shieldEnabled(_ defaults: UserDefaults) -> Bool {
        defaults.object(forKey: shieldEnabledKey) == nil
            ? true : defaults.bool(forKey: shieldEnabledKey)
    }

    /// The stored rail width when it is inside the grip's window.
    static func railWidth(_ defaults: UserDefaults) -> Double? {
        let stored = defaults.double(forKey: railWidthKey)
        return railWidthRange.contains(stored) ? stored : nil
    }

    static func zoom(_ profile: String, defaults: UserDefaults) -> Double {
        defaults.double(forKey: zoomPrefix + profile)
    }

    /// NSH's decodeFlag: booleans and the legacy String(flag)/number shapes
    /// all mean the same thing; anything else keeps the fallback.
    static func decodeFlag(_ raw: Any?, _ fallback: Bool) -> Bool {
        if let flag = raw as? Bool { return flag }
        if let text = raw as? String {
            if text == "true" || text == "1" { return true }
            if text == "false" || text == "0" { return false }
        }
        if let number = raw as? NSNumber { return number != 0 }
        return fallback
    }

    /// The number twin of decodeFlag.
    static func decodeNumber(_ raw: Any?, _ fallback: Double) -> Double {
        if let number = raw as? NSNumber { return number.doubleValue }
        if let text = raw as? String, let value = Double(text) { return value }
        return fallback
    }

    /// The one-time NSH import: maps NSH's layout and shield keys onto
    /// FishKit's when FishKit has never written its own value, stamps the
    /// schema and reports whether anything was written. `hostID` hashes an
    /// exception host into FishKit's slot IDs; the caller injects it (the
    /// lab hosts pass FishHostID) so this file stays header-free for
    /// FishStatus, which links no shield object.
    @discardableResult
    static func importNSH(into defaults: UserDefaults,
                          read: (String) -> Any?,
                          hostID: (String) -> UInt64 = { _ in 0 }) -> Bool {
        guard schema(defaults) < currentSchema else { return false }
        var wrote = false
        if defaults.object(forKey: railPinnedKey) == nil,
           let pinned = read("surffish.rail") {
            defaults.set(decodeFlag(pinned, false), forKey: railPinnedKey)
            wrote = true
        }
        if defaults.object(forKey: railWidthKey) == nil,
           let width = read("surffish.railwidth") {
            let value = decodeNumber(width, 0)
            if railWidthRange.contains(value) {
                defaults.set(value, forKey: railWidthKey)
                wrote = true
            }
        }
        // NSH's ad-block shield maps onto FishKit's: `surffish.blocking` is
        // the on/off bit, and `surffish.adexceptions` is a Record of origin
        // to "blocking off for that site" — up to four true origins become
        // FishKit's host-ID exception slots, sorted for determinism.
        if defaults.object(forKey: shieldEnabledKey) == nil,
           let blocking = read("surffish.blocking") {
            defaults.set(decodeFlag(blocking, true), forKey: shieldEnabledKey)
            wrote = true
        }
        if defaults.object(forKey: shieldExceptionsKey) == nil,
           let exceptions = read("surffish.adexceptions") as? [String: Any] {
            var slots: [NSNumber] = []
            for origin in exceptions.keys.sorted() {
                guard decodeFlag(exceptions[origin], false),
                      let host = URL(string: origin)?.host else { continue }
                slots.append(NSNumber(value: hostID(host)))
                if slots.count == 4 { break }
            }
            while slots.count < 4 { slots.append(NSNumber(value: 0)) }
            defaults.set(slots, forKey: shieldExceptionsKey)
            wrote = true
        }
        defaults.set(currentSchema, forKey: schemaKey)
        return wrote
    }
}

/// NSH's harness storage, read-only: `storage.json` is a flat map of
/// JSON-encoded strings and `storage.log` replays its change journal on
/// top — nsh-engine's FileStorage contract, where compaction is deferred
/// so reading only the snapshot can miss recent settings. Values decode
/// twice: the outer file maps key to string, the inner string is the JSON
/// value. The directory is NSH's app id, not FishKit's.
enum FishNSHStore {
    static let directoryName = "com.pylotlight.surffish-nsh-frame"

    static var defaultDirectory: URL? {
        FileManager.default
            .urls(for: .applicationSupportDirectory, in: .userDomainMask)
            .first?
            .appendingPathComponent(directoryName, isDirectory: true)
    }

    /// The decoded value for `key`, or nil when absent.
    static func read(in directory: URL, key: String) -> Any? {
        var entries = snapshot(in: directory)
        replay(&entries, in: directory)
        guard let encoded = entries[key],
              let data = encoded.data(using: .utf8) else { return nil }
        // NSH stores bare fragments ("false", "249.78") as the inner JSON,
        // which the reader only accepts with .allowFragments.
        return try? JSONSerialization.jsonObject(with: data, options: [.allowFragments])
    }

    static func read(key: String) -> Any? {
        guard let directory = defaultDirectory else { return nil }
        return read(in: directory, key: key)
    }

    private static func snapshot(in directory: URL) -> [String: String] {
        let url = directory.appendingPathComponent("storage.json")
        guard let data = try? Data(contentsOf: url),
              let entries = try? JSONSerialization.jsonObject(with: data)
                  as? [String: String]
        else { return [:] }
        return entries
    }

    /// Applies the journal: `["set", key, value]`, `["remove", key]` and
    /// `["clear"]`, one JSON array per line, in order.
    private static func replay(_ entries: inout [String: String], in directory: URL) {
        let url = directory.appendingPathComponent("storage.log")
        guard let text = try? String(contentsOf: url, encoding: .utf8) else { return }
        for line in text.split(separator: "\n") {
            guard let data = line.data(using: .utf8),
                  let change = try? JSONSerialization.jsonObject(with: data) as? [Any],
                  let operation = change.first as? String else { continue }
            switch operation {
            case "set":
                if change.count >= 3, let key = change[1] as? String,
                   let value = change[2] as? String {
                    entries[key] = value
                }
            case "remove":
                if change.count >= 2, let key = change[1] as? String {
                    entries.removeValue(forKey: key)
                }
            case "clear":
                entries.removeAll()
            default:
                break
            }
        }
    }
}
