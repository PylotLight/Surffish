import Foundation
import CoreGraphics

enum Navigation {
    static func address(_ input: String) -> URL? {
        let text = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, !text.hasPrefix("/"), !text.contains("\\"),
              !text.unicodeScalars.contains(where: CharacterSet.controlCharacters.contains) else { return nil }
        // Local fixtures may use host:port. Only HTTP(S) may carry a scheme.
        let value = text.contains("://") ? text : "https://" + text
        guard let url = URL(string: value), permits(url), url.host != nil else { return nil }
        return url
    }

    static func permits(_ url: URL?) -> Bool {
        guard let url else { return false }
        if url.absoluteString == "about:blank" || url.absoluteString.hasPrefix("about:blank#") { return true }
        return ["https", "http"].contains(url.scheme?.lowercased() ?? "")
            && url.host?.isEmpty == false && url.user == nil && url.password == nil
            && (url.port.map { (1...65535).contains($0) } ?? true)
    }

    static func popup(remaining: Int, userLink: Bool, url: URL?) -> Bool {
        remaining > 0 && userLink && permits(url) && url?.host != nil
    }
}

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
        let right = shelfOpen ? Self.shelf : 8
        let maximum = min(350, max(Self.collapsed, size.width - right - Self.minimumPage))
        railWidth = expanded ? min(max(164, preferredRail), maximum) : Self.collapsed
        let width: CGFloat = max(0, size.width - railWidth - right)
        let height: CGFloat = max(0, size.height - Self.toolbar - 8)
        page = CGRect(x: railWidth, y: 8, width: width, height: height)
        addressWidth = min(focused ? 620 : 380, max(0, size.width - 480))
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
