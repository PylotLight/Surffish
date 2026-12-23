import AppKit
import Foundation
import WebKit

// F12: the extension registry for the Swift hosts. One controller per load;
// the app grants match patterns and permissions from the manifest, never the
// worker; the tab adapters mirror tests/Extensions.swift so content-script
// injection, messaging and delegate events behave exactly like the headless
// probe. Host UI consumes callbacks — action updates, popup requests and
// extension-opened tabs — and never touches the WebKit extension objects
// directly. Reloading always mints a fresh identifier: WebKit breaks a
// recycled identifier's worker (probe X04).

@MainActor
final class ExtensionTab: NSObject, WKWebExtensionTab {
    let view: WKWebView
    let id: UInt32
    weak var window: ExtensionWindow?
    var isSelectedTab = false
    var onActivate: ((UInt32) -> Void)?
    var onClose: ((UInt32) -> Void)?

    init(view: WKWebView, id: UInt32) {
        self.view = view
        self.id = id
    }

    func window(for context: WKWebExtensionContext) -> (any WKWebExtensionWindow)? { window }
    func index(in context: WKWebExtensionContext) -> Int { window?.tabs.firstIndex { $0 === self } ?? 0 }
    func webView(for context: WKWebExtensionContext) -> WKWebView? { view }
    func title(for context: WKWebExtensionContext) -> String? { view.title }
    func url(for context: WKWebExtensionContext) -> URL? { view.url }
    func pendingURL(for context: WKWebExtensionContext) -> URL? { view.url }
    func isLoadingComplete(for context: WKWebExtensionContext) -> Bool { !view.isLoading }
    func isSelected(for context: WKWebExtensionContext) -> Bool { isSelectedTab }

    func setSelected(_ selected: Bool, for context: WKWebExtensionContext,
                     completionHandler: ((any Error)?) -> Void) {
        isSelectedTab = selected
        completionHandler(nil)
    }

    func activate(for context: WKWebExtensionContext, completionHandler: ((any Error)?) -> Void) {
        onActivate?(id)
        completionHandler(nil)
    }

    func close(for context: WKWebExtensionContext, completionHandler: ((any Error)?) -> Void) {
        onClose?(id)
        completionHandler(nil)
    }
}

@MainActor
final class ExtensionWindow: NSObject, WKWebExtensionWindow {
    var tabs: [ExtensionTab] = []
    weak var active: ExtensionTab?

    func tabs(for context: WKWebExtensionContext) -> [any WKWebExtensionTab] { tabs }
    func activeTab(for context: WKWebExtensionContext) -> (any WKWebExtensionTab)? { active }
    func windowType(for context: WKWebExtensionContext) -> WKWebExtension.WindowType { .normal }
    func isPrivate(for context: WKWebExtensionContext) -> Bool { false }
    func frame(for context: WKWebExtensionContext) -> CGRect { CGRect(x: 0, y: 0, width: 1100, height: 760) }
}

@MainActor
final class ExtensionHost: NSObject, WKWebExtensionControllerDelegate {
    private(set) var controller: WKWebExtensionController?
    private(set) var context: WKWebExtensionContext?
    private(set) var window = ExtensionWindow()
    private var tabs: [UInt32: ExtensionTab] = [:]
    private var loads = 0

    /// Fired on every worker badge/title update; the toolbar mirrors it.
    var onActionUpdate: ((_ badge: String?, _ label: String?) -> Void)?
    /// Fired when the worker asks for its popup; the host anchors it.
    var onPopupRequest: ((_ action: WKWebExtension.Action) -> Void)?
    /// Fired when the worker opens a tab through the controller.
    var onOpenTab: ((_ url: URL?) -> Void)?
    /// F16: the `com.pylotlight.surffish.touchid` channel NSH's
    /// bramble_touch_id.js sends on; the host answers with the {id, value} /
    /// {error} dicts the wrapper expects.
    var onTouchID: (@MainActor ([String: Any]) async -> [String: Any])?

    var isLoaded: Bool { context?.isLoaded ?? false }
    var actionBadge: String? { context?.action(for: nil)?.badgeText }
    var actionLabel: String? { context?.action(for: nil)?.label }
    var optionsURL: URL? { context?.optionsPageURL }

    /// F16: NSH keys store installs `amo:{guid}` (firefox_store.rs) and pins
    /// the context identifier so storage and update checks key on the ID the
    /// store knows. The bundled extensions carry their store IDs here; the
    /// real-extension probe cross-checks them against the staged inventory.
    /// Loads keep minting fresh identifiers because WebKit breaks a recycled
    /// one (probe X04); the store feed consumes these pins when it lands.
    static let pinnedStoreIDs: [String: String] = [
        "bramble": "firefox@bramble.app",
        "uBOLite": "uBOLiteRedux@raymondhill.net",
    ]

    /// NSH's install key for a pinned extension: `amo:{guid}`.
    static func storeKey(for name: String) -> String? {
        pinnedStoreIDs[name].map { "amo:\($0)" }
    }

    /// Loads the fixture (or any directory) with app-granted patterns and
    /// permissions. `nil` permissions grant exactly what the manifest
    /// requests; a set grants exactly that set. Every load gets its own
    /// controller, window and identifier, so a profile switch can reload
    /// cleanly.
    func load(baseURL: URL, identifier: String, grant: [String], deny: [String],
              permissions: Set<WKWebExtension.Permission>? = nil) async throws -> WKWebExtensionContext {
        let controller = WKWebExtensionController()
        controller.delegate = self
        loads += 1
        let unique = "\(identifier)-\(loads)"
        let webExtension = try await WKWebExtension(resourceBaseURL: baseURL)
        let context = WKWebExtensionContext(for: webExtension)
        context.uniqueIdentifier = unique
        context.baseURL = URL(string: "webkit-extension://\(unique)/")!
        // Ephemeral page stores count as private; without this the context
        // injects nothing at all.
        context.hasAccessToPrivateData = true
        for pattern in grant {
            context.setPermissionStatus(.grantedExplicitly,
                                        for: try WKWebExtension.MatchPattern(string: pattern))
        }
        for pattern in deny {
            context.setPermissionStatus(.deniedExplicitly,
                                        for: try WKWebExtension.MatchPattern(string: pattern))
        }
        for permission in permissions ?? webExtension.requestedPermissions {
            context.setPermissionStatus(.grantedExplicitly, for: permission)
        }
        window = ExtensionWindow()
        controller.didOpenWindow(window)
        try controller.load(context)
        self.controller = controller
        self.context = context
        return context
    }

    func attach(id: UInt32, view: WKWebView) {
        guard let controller else { return }
        detach(id)
        let tab = ExtensionTab(view: view, id: id)
        tab.window = window
        tab.onActivate = { [weak self] id in self?.activate(id) }
        tab.onClose = { [weak self] id in self?.detach(id) }
        window.tabs.append(tab)
        tabs[id] = tab
        controller.didOpenTab(tab)
        activate(id)
    }

    func activate(_ id: UInt32) {
        guard let controller, let tab = tabs[id] else { return }
        let previous = window.active
        for other in window.tabs { other.isSelectedTab = other === tab }
        window.active = tab
        controller.didActivateTab(tab, previousActiveTab: previous)
        controller.didSelectTabs([tab])
    }

    func detach(_ id: UInt32) {
        guard let controller, let tab = tabs[id] else { return }
        window.tabs.removeAll { $0 === tab }
        tabs[id] = nil
        if window.active === tab { window.active = window.tabs.last }
        controller.didCloseTab(tab, windowIsClosing: false)
    }

    func performAction(for id: UInt32) {
        guard let tab = tabs[id] else { return }
        context?.performAction(for: tab)
    }

    func popupWebView(for id: UInt32) -> WKWebView? {
        guard let tab = tabs[id] else { return nil }
        return context?.action(for: tab)?.popupWebView
    }

    /// The ported bramble_unlock.js body: bundled in a real window, read
    /// from the repo path when running bare like the probes.
    static func brambleUnlockBody() -> String? {
        if let url = Bundle.main.url(forResource: "bramble_unlock", withExtension: "js"),
           let body = try? String(contentsOf: url, encoding: .utf8) {
            return body
        }
        return try? String(contentsOfFile: "resources/bramble_unlock.js", encoding: .utf8)
    }

    /// F16: runs the unlock body over a page in a private content world —
    /// NSH's bramble_unlock.rs equivalent. The reply is "" (no vault form or
    /// no trusted submit), "unlocked", "rejected" or "enroll:<secret>".
    func unlockBramble(in view: WKWebView, expected: String, secret: String) async -> String {
        guard let body = Self.brambleUnlockBody() else { return "" }
        // The page world, not a named client world: the body is a wrapped
        // function that leaks no globals. WebKit loses the first completion
        // of a fresh document ("no longer reachable" while the body dies
        // early), so retry once — NSH's poll loop hid the same quirk.
        for _ in 0..<2 {
            let reply = try? await view.callAsyncJavaScript(body,
                                                        arguments: ["expected": expected,
                                                                    "secret": secret],
                                                        contentWorld: .page)
            if let reply = reply as? String { return reply }
        }
        return ""
    }

    func unloadAll() {
        guard let controller else { return }
        for tab in window.tabs { tabs[tab.id] = nil }
        window.tabs.removeAll()
        if let context, context.isLoaded { try? controller.unload(context) }
        self.context = nil
        self.controller = nil
        window = ExtensionWindow()
    }

    func webExtensionController(_ controller: WKWebExtensionController,
                                openNewTabUsing configuration: WKWebExtension.TabConfiguration,
                                for extensionContext: WKWebExtensionContext,
                                completionHandler: ((any WKWebExtensionTab)?, (any Error)?) -> Void) {
        onOpenTab?(configuration.url)
        completionHandler(nil, nil)
    }

    func webExtensionController(_ controller: WKWebExtensionController,
                                didUpdate action: WKWebExtension.Action,
                                forExtensionContext context: WKWebExtensionContext) {
        onActionUpdate?(action.badgeText, action.label)
    }

    func webExtensionController(_ controller: WKWebExtensionController,
                                presentActionPopup action: WKWebExtension.Action,
                                for context: WKWebExtensionContext,
                                completionHandler: ((any Error)?) -> Void) {
        onPopupRequest?(action)
        completionHandler(nil)
    }

    func webExtensionController(_ controller: WKWebExtensionController,
                                sendMessage message: Any,
                                toApplicationWithIdentifier identifier: String?,
                                for context: WKWebExtensionContext) async throws -> Any? {
        // F16: the Touch ID channel answers with the key dicts; every other
        // app message keeps the fixture's app-reply round trip.
        if identifier == "com.pylotlight.surffish.touchid",
           let message = message as? [String: Any], let onTouchID {
            return await onTouchID(message)
        }
        return ["type": "app-reply"]
    }

    func webExtensionController(_ controller: WKWebExtensionController,
                                connectUsing port: WKWebExtension.MessagePort,
                                for context: WKWebExtensionContext,
                                completionHandler: ((any Error)?) -> Void) {
        port.messageHandler = { _, _ in port.sendMessage(["type": "port-reply"], completionHandler: nil) }
        completionHandler(nil)
    }
}
