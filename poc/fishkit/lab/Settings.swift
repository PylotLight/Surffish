import Foundation

// F17: the versioned FishKit settings store. One owner for every defaults
// key the browser hosts and FishStatus share, the layout schema version,
// and the legacy-shape coercion older profiles need (String("true") flags
// and numeric strings — NSH's decodeFlag/decodeNumber). The wire format
// stays the legacy keys, so the hosts and FishStatus keep reading what they
// already read; the store owns defaults and validation ranges. Pure logic:
// no files, no window, probe-friendly.

enum FishSettings {
    // The schema version of the stored defaults layout.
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
}

