import Foundation

// F10: per-profile omnibox history. Finished http(s) navigations are recorded
// most-recent-first, one entry per URL, capped at 200. The address field
// offers NSMenu completion while it is edited: up to eight stored entries
// whose absolute URL or host starts with the typed prefix, matched
// case-insensitively. Choosing an entry loads it; dismissing the menu leaves
// the field text untouched.
enum History {
    static let limit = 200
    static let suggestionLimit = 8

    private static func key(_ profile: Profile) -> String { "fishkit.history.\(profile.rawValue)" }

    static func load(_ profile: Profile) -> [String] {
        (UserDefaults.standard.array(forKey: key(profile)) as? [String] ?? []).prefix(limit).map { $0 }
    }

    static func record(_ url: URL, profile: Profile) {
        var entries = load(profile)
        let value = url.absoluteString
        entries.removeAll { $0 == value }
        entries.insert(value, at: 0)
        UserDefaults.standard.set(Array(entries.prefix(limit)), forKey: key(profile))
    }

    static func suggestions(_ input: String, profile: Profile) -> [String] {
        let prefix = input.trimmingCharacters(in: .whitespaces).lowercased()
        guard !prefix.isEmpty else { return [] }
        return load(profile).compactMap { entry -> String? in
            guard let url = URL(string: entry) else { return nil }
            let hostHit = url.host.map { $0.lowercased().hasPrefix(prefix) } ?? false
            return url.absoluteString.lowercased().hasPrefix(prefix) || hostHit ? entry : nil
        }.prefix(suggestionLimit).map { $0 }
    }
}
