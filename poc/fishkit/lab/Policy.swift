import Foundation
import CoreGraphics

// F10's navigation policy. Under BLOOD the text rules and the scheme/host
// policy are fishcore's fish_navigation_* exports: candidates cross as byte
// blobs and the parsed URL's pieces cross as one newline-joined parts blob
// (URLs never carry a raw newline) plus the port as an i64 (-1 absent).
// Swift keeps the URL parsing Foundation owns and the Profile identities.
enum Navigation {
    static func address(_ input: String) -> URL? {
        #if BLOOD
        let text = Array(input.utf8)
        var candidate = [UInt8](repeating: 0, count: text.count + 8)
        let length = text.withUnsafeBufferPointer { textPtr in
            candidate.withUnsafeMutableBufferPointer { candidatePtr in
                fish_navigation_candidate(textPtr.baseAddress, textPtr.count,
                                          candidatePtr.baseAddress, candidatePtr.count)
            }
        }
        precondition(blood_last_trap_code() == 0, "Blood navigation trapped")
        guard length > 0 else { return nil }
        guard let url = URL(string: String(decoding: candidate[0..<Int(length)],
                                           as: UTF8.self)) else { return nil }
        return permits(url) ? url : nil
        #else
        let text = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, !text.hasPrefix("/"), !text.contains("\\"),
              !text.unicodeScalars.contains(where: CharacterSet.controlCharacters.contains) else { return nil }
        // Local fixtures may use host:port. Only HTTP(S) may carry a scheme.
        let value = text.contains("://") ? text : "https://" + text
        guard let url = URL(string: value), permits(url), url.host != nil else { return nil }
        return url
        #endif
    }

    static func permits(_ url: URL?) -> Bool {
        #if BLOOD
        guard let url else { return false }
        let joined = Array([url.scheme ?? "", url.host ?? "", url.user ?? "", url.password ?? "",
                            url.absoluteString].joined(separator: "\n").utf8)
        let port: Int64 = url.port.map { Int64($0) } ?? -1
        let permitted = joined.withUnsafeBufferPointer { ptr in
            fish_navigation_permits(ptr.baseAddress, ptr.count, port)
        }
        precondition(blood_last_trap_code() == 0, "Blood navigation trapped")
        return permitted == 1
        #else
        guard let url else { return false }
        if url.absoluteString == "about:blank" || url.absoluteString.hasPrefix("about:blank#") { return true }
        return ["https", "http"].contains(url.scheme?.lowercased() ?? "")
            && url.host?.isEmpty == false && url.user == nil && url.password == nil
            && (url.port.map { (1...65535).contains($0) } ?? true)
        #endif
    }

    static func popup(remaining: Int, userLink: Bool, url: URL?) -> Bool {
        remaining > 0 && userLink && permits(url) && url?.host != nil
    }
}

// The lab frame-layout contract. Under BLOOD the geometry is fishcore's
// fish_frame_metrics — the rail, page and address-field rules in points,
// with the same constants — and Swift keeps the CGRect assembly. The static
// defaults stay as the public layout API and the mirror build's source.
struct FrameMetrics {
    static let collapsed: CGFloat = 58
    static let shelf: CGFloat = 218
    static let toolbar: CGFloat = 37
    static let addressHeight: CGFloat = 27
    static let minimumPage: CGFloat = 360

    let railWidth: CGFloat
    let page: CGRect
    let addressWidth: CGFloat

    init(size: CGSize, preferredRail: CGFloat, expanded: Bool, shelfOpen: Bool, focused: Bool) {
        #if BLOOD
        var layout = [Double](repeating: 0, count: 6)
        let applied = layout.withUnsafeMutableBufferPointer { layoutPtr in
            fish_frame_metrics(Double(size.width), Double(size.height), Double(preferredRail),
                               expanded ? 1 : 0, shelfOpen ? 1 : 0, focused ? 1 : 0,
                               layoutPtr.baseAddress, layoutPtr.count)
        }
        precondition(blood_last_trap_code() == 0, "Blood frame layout trapped")
        precondition(applied == 1, "Blood rejected a frame layout")
        railWidth = CGFloat(layout[0])
        page = CGRect(x: CGFloat(layout[1]), y: CGFloat(layout[2]),
                      width: CGFloat(layout[3]), height: CGFloat(layout[4]))
        addressWidth = CGFloat(layout[5])
        #else
        let right = shelfOpen ? Self.shelf : 8
        let maximum = min(350, max(Self.collapsed, size.width - right - Self.minimumPage))
        railWidth = expanded ? min(max(164, preferredRail), maximum) : Self.collapsed
        let width: CGFloat = max(0, size.width - railWidth - right)
        let height: CGFloat = max(0, size.height - Self.toolbar - 8)
        page = CGRect(x: railWidth, y: 8, width: width, height: height)
        addressWidth = min(focused ? 620 : 380, max(0, size.width - 480))
        #endif
    }
}

enum Profile: String {
    case ephemeral, persistent

    // Dedicated Lab stores, disjoint even if the two builds share a developer identity.
    var identifier: UUID? {
        guard self == .persistent else { return nil }
        #if BLOOD
        return UUID(uuidString: "2B287757-0034-4DB1-AD50-96B8D31F336F")
        #else
        return UUID(uuidString: "FB4DFB0A-4F5D-4546-95DA-A1D15D50251E")
        #endif
    }
}
