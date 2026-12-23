import Foundation

// F17 probe: the versioned settings store and the one-time NSH import,
// exercised against injected defaults suites and an injected NSH reader —
// no NSH process, no file, no window.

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

        // Fresh defaults: the import maps NSH's layout keys and stamps the
        // schema; a second import never runs again.
        let suite = freshSuite("fishkit.settings.probe")
        let nsh: [String: Any] = ["surffish.rail": true, "surffish.railwidth": 210.0]
        try expect(FishSettings.importNSH(into: suite, read: { nsh[$0] }),
                   "a first import writes when NSH has values")
        try expect(suite.bool(forKey: FishSettings.railPinnedKey),
                   "the pinned rail imports")
        try expect(suite.double(forKey: FishSettings.railWidthKey) == 210,
                   "the rail width imports inside the grip window")
        try expect(FishSettings.schema(suite) == FishSettings.currentSchema,
                   "the import stamps the schema")
        try expect(!FishSettings.importNSH(into: suite, read: { _ in nil }),
                   "the import is once-only")

        // Existing FishKit values win: the import never overwrites.
        let existing = freshSuite("fishkit.settings.existing")
        existing.set(true, forKey: FishSettings.railPinnedKey)
        existing.set(300.0, forKey: FishSettings.railWidthKey)
        _ = FishSettings.importNSH(into: existing, read: { key in
            key == "surffish.rail" ? false : (key == "surffish.railwidth" ? 180.0 : nil)
        })
        try expect(existing.bool(forKey: FishSettings.railPinnedKey),
                   "an existing pin survives the import")
        try expect(existing.double(forKey: FishSettings.railWidthKey) == 300,
                   "an existing width survives the import")

        // Out-of-range widths keep the host default, and the schema is
        // stamped even when nothing was written.
        let empty = freshSuite("fishkit.settings.empty")
        try expect(!FishSettings.importNSH(into: empty, read: { _ in nil }),
                   "an absent NSH store writes nothing")
        try expect(empty.object(forKey: FishSettings.railWidthKey) == nil,
                   "no width is invented")
        try expect(FishSettings.schema(empty) == FishSettings.currentSchema,
                   "the schema stamps regardless")
        let wide = freshSuite("fishkit.settings.wide")
        _ = FishSettings.importNSH(into: wide, read: { $0 == "surffish.railwidth" ? "9999" : nil })
        try expect(wide.object(forKey: FishSettings.railWidthKey) == nil,
                   "an out-of-range width is rejected")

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

        // The NSH reader decodes the harness's double-encoded storage and
        // replays its journal: sets win, removes drop, journal-only keys
        // appear. The fixture mirrors nsh-engine's FileStorage contract.
        let store = FileManager.default.temporaryDirectory
            .appendingPathComponent("fishkit-nsh-store-\(UUID().uuidString)",
                                    isDirectory: true)
        try FileManager.default.createDirectory(at: store, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: store) }
        let storage: [String: String] = [
            "surffish.rail": "true",
            "surffish.railwidth": "210",
            "surffish.blocking": "false",
            "surffish.adexceptions":
                "{\"https://a.example\":true,\"https://b.example\":false}",
            "surffish.stale": "\"dropped\"",
        ]
        let storageData = try JSONSerialization.data(withJSONObject: storage)
        try storageData.write(to: store.appendingPathComponent("storage.json"))
        let journal = """
        ["set","surffish.stale","\\"kept\\""]
        ["set","surffish.railwidth","188.5"]
        ["remove","surffish.rail"]
        ["set","surffish.extra","42"]
        """
        try journal.write(to: store.appendingPathComponent("storage.log"),
                          atomically: true, encoding: .utf8)
        try expect(FishNSHStore.read(in: store, key: "surffish.rail") == nil,
                   "a journal remove drops the snapshot value")
        try expect((FishNSHStore.read(in: store, key: "surffish.railwidth") as? Double) == 188.5,
                   "the last journal set wins")
        try expect((FishNSHStore.read(in: store, key: "surffish.extra") as? Int) == 42,
                   "journal-only keys appear")
        try expect(FishNSHStore.read(in: store, key: "surffish.stale") as? String == "kept",
                   "journal sets override snapshot values")

        // The import maps the shield keys through the injected host IDs:
        // `surffish.blocking` is the bit, true adexception origins become
        // host-ID slots and the array pads to four.
        let mapped = freshSuite("fishkit.settings.mapped")
        try expect(FishSettings.importNSH(
                       into: mapped,
                       read: { FishNSHStore.read(in: store, key: $0) },
                       hostID: { host in UInt64(host.count) }),
                   "the shield import writes when NSH has values")
        try expect(!FishSettings.shieldEnabled(mapped),
                   "surffish.blocking imports the shield bit")
        let slots = mapped.array(forKey: FishSettings.shieldExceptionsKey) as? [NSNumber] ?? []
        try expect(slots.count == 4, "the exception slots pad to four")
        try expect(slots.first?.uint64Value == UInt64("a.example".count),
                   "the first true origin maps to its host ID")
        try expect(slots[1].uint64Value == 0, "a false origin leaves the slot empty")

        print("Passed settings schema, legacy coercion and the one-time NSH import")
    }
}
