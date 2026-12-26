import Foundation

// F10: per-profile session restore. A record is value-only JSON in
// UserDefaults: ordered tab URL strings (empty for a tab without a committed
// URL), the selected slot index and the rail-pinned flag. One record per
// profile; missing or corrupt data leaves the host on its default launch.
// Under BLOOD the wire is fishcore's session format — the newline-joined
// URL blob, the separator, the selected-slot byte and the flag byte — with
// decode reporting corruption as u64.MAX; Swift keeps the UserDefaults
// storage, the profile keys and the Codable fallback for the mirror build.
struct SessionRecord: Codable, Equatable {
    var urls: [String] = []
    var selected: Int = 0
    var pinned: Bool = false
}

enum Session {
    private static func key(_ profile: Profile) -> String { "fishkit.session.\(profile.rawValue)" }

    static func save(_ record: SessionRecord, profile: Profile) {
        #if BLOOD
        let blob = Array(record.urls.joined(separator: "\n").utf8)
        var wire = [UInt8](repeating: 0, count: blob.count + 3)
        let written = blob.withUnsafeBufferPointer { blobPtr in
            wire.withUnsafeMutableBufferPointer { wirePtr in
                fish_session_encode(blobPtr.baseAddress, blobPtr.count,
                                    UInt64(clamping: record.selected), record.pinned ? 1 : 0,
                                    wirePtr.baseAddress, wirePtr.count)
            }
        }
        precondition(blood_last_trap_code() == 0, "Blood session encode trapped")
        guard written > 0 else { return }
        UserDefaults.standard.set(Data(wire), forKey: key(profile))
        #else
        // Keep the Swift-only record runnable without the generated header.
        guard let data = try? JSONEncoder().encode(record) else { return }
        UserDefaults.standard.set(data, forKey: key(profile))
        #endif
    }

    static func load(_ profile: Profile) -> SessionRecord? {
        #if BLOOD
        guard let data = UserDefaults.standard.data(forKey: key(profile)) else { return nil }
        let wire = [UInt8](data)
        var urlsOut = [UInt8](repeating: 0, count: wire.count > 3 ? wire.count - 3 : 0)
        let packed = wire.withUnsafeBufferPointer { wirePtr in
            urlsOut.withUnsafeMutableBufferPointer { urlsPtr in
                fish_session_decode(wirePtr.baseAddress, wirePtr.count,
                                    urlsPtr.baseAddress, urlsPtr.count)
            }
        }
        precondition(blood_last_trap_code() == 0, "Blood session decode trapped")
        guard packed != UInt64.max else { return nil }
        let text = urlsOut.isEmpty ? "" : String(decoding: urlsOut, as: UTF8.self)
        return SessionRecord(urls: text.isEmpty ? [] : text.components(separatedBy: "\n"),
                             selected: Int(packed / 2), pinned: packed % 2 == 1)
        #else
        guard let data = UserDefaults.standard.data(forKey: key(profile)) else { return nil }
        return try? JSONDecoder().decode(SessionRecord.self, from: data)
        #endif
    }
}
