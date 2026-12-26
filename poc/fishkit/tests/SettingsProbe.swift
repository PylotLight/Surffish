import Foundation

// F17 probe: the versioned settings store, exercised against injected
// defaults suites — no files, no window.

enum SettingsProbeFailure: Error { case unexpected(String) }

@MainActor
func expect(_ condition: Bool, _ what: String) throws {
    guard condition else { throw SettingsProbeFailure.unexpected(what) }
}

func freshSuite(_ name: String) -> UserDefaults {
    let suite = UserDefaults(suiteName: name)!
    suite.removePersistentDomain(forName: name)
    return suite
}

@main
struct Settings {
    static func main() async {
        do {
            try await run()
        } catch {
            print("Settings probe failed: \(error)")
            exit(1)
        }
    }

    @MainActor
    static func run() async throws {
        #if BLOOD
        precondition(blood_thread_enter() == 0)
        defer { blood_thread_leave() }
        #endif
        // Legacy-shape coercion matches NSH's decodeFlag/decodeNumber.
        try expect(FishSettings.decodeFlag(true, false), "true decodes")
        try expect(FishSettings.decodeFlag("true", false),
                   "the String flag shape decodes")
        try expect(FishSettings.decodeFlag("false", true) == false,
                   "the String false shape decodes")
        try expect(FishSettings.decodeFlag(nil, true), "absent keeps the fallback")
        try expect(FishSettings.decodeFlag("nonsense", true), "garbage keeps the fallback")
        try expect(FishSettings.decodeNumber("210", 0) == 210, "numeric strings decode")
        try expect(FishSettings.decodeNumber(nil, 7) == 7, "absent numbers keep the fallback")

        // The shared readouts resolve through the store.
        let shield = freshSuite("fishkit.settings.shield")
        try expect(FishSettings.shieldEnabled(shield), "the shield defaults on")
        shield.set(false, forKey: FishSettings.shieldEnabledKey)
        try expect(!FishSettings.shieldEnabled(shield), "a stored shield-off reads")
        try expect(FishSettings.railWidth(shield) == nil, "no width reads nil")
        shield.set(200.0, forKey: FishSettings.railWidthKey)
        try expect(FishSettings.railWidth(shield) == 200, "an in-range width reads")
        shield.set(163.9, forKey: FishSettings.railWidthKey)
        try expect(FishSettings.railWidth(shield) == nil, "a below-range width reads nil")
        try expect(FishSettings.zoom("persistent", defaults: shield) == 0,
                   "an absent zoom reads zero")

        print("Passed settings store readouts and legacy coercion")
    }
}
