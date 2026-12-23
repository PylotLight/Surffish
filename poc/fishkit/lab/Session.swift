import Foundation

// F10: per-profile session restore. A record is value-only JSON in
// UserDefaults: ordered tab URL strings (empty for a tab without a committed
// URL), the selected slot index and the rail-pinned flag. One record per
// profile; missing or corrupt data leaves the host on its default launch.
struct SessionRecord: Codable, Equatable {
    var urls: [String] = []
    var selected: Int = 0
    var pinned: Bool = false
}

enum Session {
    private static func key(_ profile: Profile) -> String { "fishkit.session.\(profile.rawValue)" }

    static func save(_ record: SessionRecord, profile: Profile) {
        guard let data = try? JSONEncoder().encode(record) else { return }
        UserDefaults.standard.set(data, forKey: key(profile))
    }

    static func load(_ profile: Profile) -> SessionRecord? {
        guard let data = UserDefaults.standard.data(forKey: key(profile)) else { return nil }
        return try? JSONDecoder().decode(SessionRecord.self, from: data)
    }
}
