import Foundation

// F17: the versioned FishKit settings store. One owner for every defaults
// key the browser hosts and FishStatus share, the layout schema version,
// and the legacy-shape coercion older profiles need (String("true") flags
// and numeric strings — NSH's decodeFlag/decodeNumber). The wire format
// stays the legacy keys, so the hosts and FishStatus keep reading what they
// already read; the store owns defaults and validation ranges. Under BLOOD
// the coercion and the rail window are fishcore's fish_settings_* exports:
// Swift decomposes a stored value into the ABI's shape tag (0 absent,
// 1 string, 2 number) and Blood applies the decision table. Pure logic:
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
    // the grip writes; anything else keeps the host default. Blood enforces
    // the same bounds; this mirror copy backs the bridge-less build.
    static let railWidthRange = 164.0...350.0

    static func schema(_ defaults: UserDefaults) -> Int {
        defaults.integer(forKey: schemaKey)
    }

    static func shieldEnabled(_ defaults: UserDefaults) -> Bool {
        #if BLOOD
        return decodeFlagShape(storedShape(defaults.object(forKey: shieldEnabledKey)), 1) == 1
        #else
        defaults.object(forKey: shieldEnabledKey) == nil
            ? true : defaults.bool(forKey: shieldEnabledKey)
        #endif
    }

    /// The stored rail width when it is inside the grip's window.
    static func railWidth(_ defaults: UserDefaults) -> Double? {
        let stored = defaults.double(forKey: railWidthKey)
        #if BLOOD
        let inRange = fish_settings_rail_in_range(stored)
        precondition(blood_last_trap_code() == 0, "Blood settings transition trapped")
        return inRange == 1 ? stored : nil
        #else
        return railWidthRange.contains(stored) ? stored : nil
        #endif
    }

    static func zoom(_ profile: String, defaults: UserDefaults) -> Double {
        defaults.double(forKey: zoomPrefix + profile)
    }

    /// NSH's decodeFlag: booleans and the legacy String(flag)/number shapes
    /// all mean the same thing; anything else keeps the fallback.
    static func decodeFlag(_ raw: Any?, _ fallback: Bool) -> Bool {
        #if BLOOD
        return decodeFlagShape(storedShape(raw), fallback ? 1 : 0) == 1
        #else
        if let flag = raw as? Bool { return flag }
        if let text = raw as? String {
            if text == "true" || text == "1" { return true }
            if text == "false" || text == "0" { return false }
        }
        if let number = raw as? NSNumber { return number != 0 }
        return fallback
        #endif
    }

    /// The number twin of decodeFlag.
    static func decodeNumber(_ raw: Any?, _ fallback: Double) -> Double {
        #if BLOOD
        let shape = storedShape(raw)
        // Empty text crosses as a lone NUL; the parser reads it as the
        // non-matching string shape it is.
        let text = shape.text.isEmpty ? [UInt8(0)] : shape.text
        let decoded = text.withUnsafeBufferPointer { ptr in
            fish_settings_decode_number(shape.kind, ptr.baseAddress, ptr.count,
                                        shape.number, fallback)
        }
        precondition(blood_last_trap_code() == 0, "Blood settings transition trapped")
        return decoded
        #else
        if let number = raw as? NSNumber { return number.doubleValue }
        if let text = raw as? String, let value = Double(text) { return value }
        return fallback
        #endif
    }

    #if BLOOD
    private struct StoredShape {
        let kind: UInt32
        let text: [UInt8]
        let number: Double
    }

    // The ABI decomposition of a stored value: booleans are NSNumber on the
    // Objective-C side, so a flag crosses as the number shape with 0/1 —
    // the same decision the mirror's Bool arm makes.
    private static func storedShape(_ raw: Any?) -> StoredShape {
        if let text = raw as? String {
            return StoredShape(kind: 1, text: Array(text.utf8), number: 0)
        }
        if let number = raw as? NSNumber {
            return StoredShape(kind: 2, text: [], number: number.doubleValue)
        }
        return StoredShape(kind: 0, text: [], number: 0)
    }

    private static func decodeFlagShape(_ shape: StoredShape, _ fallback: UInt32) -> UInt32 {
        let text = shape.text.isEmpty ? [UInt8(0)] : shape.text
        let decoded = text.withUnsafeBufferPointer { ptr in
            fish_settings_decode_flag(shape.kind, ptr.baseAddress, ptr.count,
                                      shape.number, fallback)
        }
        precondition(blood_last_trap_code() == 0, "Blood settings transition trapped")
        return decoded
    }
    #endif
}
