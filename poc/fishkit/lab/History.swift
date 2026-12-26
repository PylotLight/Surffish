import Foundation

// F10: per-profile omnibox history. Finished http(s) navigations are recorded
// most-recent-first, one entry per URL, capped at 200. The address field
// offers NSMenu completion while it is edited: up to eight stored entries
// whose absolute URL or host starts with the typed prefix, matched
// case-insensitively. Choosing an entry loads it; dismissing the menu leaves
// the field text untouched. Under BLOOD the record and suggestion rules are
// fishcore's fish_history_step — entries cross the ABI as newline-joined URL
// blobs and Blood writes the new blob back; Swift keeps the UserDefaults
// storage, the profile keys and the caps' visible semantics.
enum History {
    static let limit = 200
    static let suggestionLimit = 8

    private static func key(_ profile: Profile) -> String { "fishkit.history.\(profile.rawValue)" }

    static func load(_ profile: Profile) -> [String] {
        (UserDefaults.standard.array(forKey: key(profile)) as? [String] ?? []).prefix(limit).map { $0 }
    }

    static func record(_ url: URL, profile: Profile) {
        #if BLOOD
        let entries = load(profile)
        let updated = historyStep(entries, url.absoluteString, 0)
        UserDefaults.standard.set(updated, forKey: key(profile))
        #else
        // Keep the Swift-only ledger runnable without the generated header.
        var entries = load(profile)
        let value = url.absoluteString
        entries.removeAll { $0 == value }
        entries.insert(value, at: 0)
        UserDefaults.standard.set(Array(entries.prefix(limit)), forKey: key(profile))
        #endif
    }

    static func suggestions(_ input: String, profile: Profile) -> [String] {
        #if BLOOD
        return historyStep(load(profile), input, 1)
        #else
        let prefix = input.trimmingCharacters(in: .whitespaces).lowercased()
        guard !prefix.isEmpty else { return [] }
        return load(profile).compactMap { entry -> String? in
            guard let url = URL(string: entry) else { return nil }
            let hostHit = url.host.map { $0.lowercased().hasPrefix(prefix) } ?? false
            return url.absoluteString.lowercased().hasPrefix(prefix) || hostHit ? entry : nil
        }.prefix(suggestionLimit).map { $0 }
        #endif
    }

    #if BLOOD
    // Blob transport for fish_history_step: newline-joined URLs in,
    // newline-joined URLs out. The out buffer is sized for the worst-case
    // record result (the stored blob plus the argument plus separators).
    private static func historyStep(_ entries: [String], _ argument: String,
                                    _ op: UInt32) -> [String] {
        let blob = Array(entries.joined(separator: "\n").utf8)
        let argumentBlob = Array(argument.utf8)
        let capacity = blob.count + argumentBlob.count + entries.count + 1
        var out = [UInt8](repeating: 0, count: capacity)
        let written = blob.withUnsafeBufferPointer { blobPtr in
            argumentBlob.withUnsafeBufferPointer { argumentPtr in
                out.withUnsafeMutableBufferPointer { outPtr in
                    fish_history_step(op, blobPtr.baseAddress, blobPtr.count,
                                      argumentPtr.baseAddress, argumentPtr.count,
                                      outPtr.baseAddress, outPtr.count)
                }
            }
        }
        precondition(blood_last_trap_code() == 0, "Blood history transition trapped")
        guard written > 0 else { return [] }
        let result = String(decoding: out[0..<Int(written)], as: UTF8.self)
        return result.components(separatedBy: "\n")
    }
    #endif
}
