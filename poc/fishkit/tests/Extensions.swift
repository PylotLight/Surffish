import Foundation
import WebKit

// Headless WebExtension probe for the FishKit-owned fixture. No window is
// shown, no GUI input is scripted and nothing leaves the loopback fixture
// server. Every assertion compares an identity, a nonce or a recorded
// delegate event; none compares elapsed time.

enum ProbeFailure: Error, CustomStringConvertible {
    case timeout(String)
    case unexpected(String)

    var description: String {
        switch self {
        case .timeout(let what): return "timed out waiting for \(what)"
        case .unexpected(let what): return what
        }
    }
}

@MainActor
func expect(_ condition: Bool, _ what: String) throws {
    guard condition else { throw ProbeFailure.unexpected(what) }
}

/// Polls an async predicate on the main actor. WebKit delivers its
/// callbacks on the main queue, which the awaiting task keeps draining.
@MainActor
func until(_ what: String, timeout: TimeInterval = 20,
           _ check: @MainActor () async throws -> Bool) async throws {
    let deadline = Date().addingTimeInterval(timeout)
    while !(try await check()) {
        guard Date() < deadline else { throw ProbeFailure.timeout(what) }
        try await Task.sleep(for: .milliseconds(50))
    }
}

@MainActor
func text(_ page: WKWebView, _ source: String) async throws -> String {
    guard let value = try await page.evaluateJavaScript(source) as? String else {
        throw ProbeFailure.unexpected("evaluateJavaScript returned no string")
    }
    return value
}

/// One WebKit tab adapter. In the real hosts the view, not the adapter,
/// owns the WebKit objects; this mirror keeps that ownership.
@MainActor
final class ProbeTab: NSObject, WKWebExtensionTab {
    let view: WKWebView
    weak var hostWindow: ProbeWindow?
    var isSelectedTab = false

    init(_ view: WKWebView) { self.view = view }

    func window(for context: WKWebExtensionContext) -> (any WKWebExtensionWindow)? { hostWindow }
    func index(in context: WKWebExtensionContext) -> Int { hostWindow?.tabs.firstIndex { $0 === self } ?? 0 }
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
        completionHandler(nil)
    }

    func close(for context: WKWebExtensionContext, completionHandler: ((any Error)?) -> Void) {
        hostWindow?.tabs.removeAll { $0 === self }
        completionHandler(nil)
    }
}

@MainActor
final class ProbeWindow: NSObject, WKWebExtensionWindow {
    var tabs: [ProbeTab] = []
    weak var active: ProbeTab?

    func tabs(for context: WKWebExtensionContext) -> [any WKWebExtensionTab] { tabs }
    func activeTab(for context: WKWebExtensionContext) -> (any WKWebExtensionTab)? { active }
    func windowType(for context: WKWebExtensionContext) -> WKWebExtension.WindowType { .normal }
    func isPrivate(for context: WKWebExtensionContext) -> Bool { false }
    func frame(for context: WKWebExtensionContext) -> CGRect { CGRect(x: 0, y: 0, width: 1100, height: 760) }
}

/// Records what WebKit asks the app to do. Each entry is one observable
/// event, so the probe asserts counts and payloads rather than races.
@MainActor
final class ProbeDelegate: NSObject, WKWebExtensionControllerDelegate {
    var actionUpdates: [String] = []
    var popupRequests: [String] = []
    var appMessages: [String] = []
    var openedTabs: [String] = []
    var ports: [WKWebExtension.MessagePort] = []
    var portMessages: [String] = []

    func webExtensionController(_ controller: WKWebExtensionController,
                                openNewTabUsing configuration: WKWebExtension.TabConfiguration,
                                for extensionContext: WKWebExtensionContext,
                                completionHandler: ((any WKWebExtensionTab)?, (any Error)?) -> Void) {
        openedTabs.append(configuration.url?.absoluteString ?? "")
        completionHandler(nil, nil)
    }

    func webExtensionController(_ controller: WKWebExtensionController,
                                didUpdate action: WKWebExtension.Action,
                                forExtensionContext context: WKWebExtensionContext) {
        actionUpdates.append(action.badgeText)
    }

    func webExtensionController(_ controller: WKWebExtensionController,
                                presentActionPopup action: WKWebExtension.Action,
                                for context: WKWebExtensionContext,
                                completionHandler: ((any Error)?) -> Void) {
        popupRequests.append(action.label)
        completionHandler(nil)
    }

    func webExtensionController(_ controller: WKWebExtensionController,
                                sendMessage message: Any,
                                toApplicationWithIdentifier identifier: String?,
                                for context: WKWebExtensionContext) async throws -> Any? {
        appMessages.append("\(identifier ?? "nil"):\(message)")
        return ["type": "app-reply"]
    }

    func webExtensionController(_ controller: WKWebExtensionController,
                                connectUsing port: WKWebExtension.MessagePort,
                                for context: WKWebExtensionContext,
                                completionHandler: ((any Error)?) -> Void) {
        ports.append(port)
        port.messageHandler = { [weak self] message, _ in
            self?.portMessages.append(String(describing: message ?? ""))
            port.sendMessage(["type": "port-reply"], completionHandler: nil)
        }
        completionHandler(nil)
    }
}

/// Owns the controller, the loaded contexts and the tab adapters, mirroring
/// the per-profile extension registry the Lab will need.
@MainActor
final class ProbeHost {
    let controller = WKWebExtensionController()
    let delegate = ProbeDelegate()
    let window = ProbeWindow()
    var tabs: [ProbeTab] = []
    private var contexts: [WKWebExtensionContext] = []

    init() {
        controller.delegate = delegate
        controller.didOpenWindow(window)
    }

    func load(_ webExtension: WKWebExtension, identifier: String,
              grant: [String] = [], deny: [String] = [],
              permissions: Set<WKWebExtension.Permission> = [],
              deniedPermissions: Set<WKWebExtension.Permission> = []) throws -> WKWebExtensionContext {
        let context = WKWebExtensionContext(for: webExtension)
        context.uniqueIdentifier = identifier
        context.baseURL = URL(string: "webkit-extension://\(identifier)/")!
        // Probe pages use ephemeral stores, which WebKit treats as private;
        // without this grant the context injects nothing at all.
        context.hasAccessToPrivateData = true
        for pattern in grant {
            context.setPermissionStatus(.grantedExplicitly,
                                        for: try WKWebExtension.MatchPattern(string: pattern))
        }
        for pattern in deny {
            context.setPermissionStatus(.deniedExplicitly,
                                        for: try WKWebExtension.MatchPattern(string: pattern))
        }
        // Requested permissions stay ungranted until the app says so;
        // WebKit hides the matching JS APIs (native messaging, for one)
        // until they are granted.
        for permission in permissions {
            context.setPermissionStatus(.grantedExplicitly, for: permission)
        }
        for permission in deniedPermissions {
            context.setPermissionStatus(.deniedExplicitly, for: permission)
        }
        try controller.load(context)
        contexts.append(context)
        return context
    }

    func open(at url: URL) -> (ProbeTab, WKWebView) {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.webExtensionController = controller
        let view = WKWebView(frame: CGRect(x: 0, y: 0, width: 800, height: 600), configuration: configuration)
        let tab = ProbeTab(view)
        tab.hostWindow = window
        window.tabs.append(tab)
        tabs.append(tab)
        controller.didOpenTab(tab)
        view.load(URLRequest(url: url))
        return (tab, view)
    }

    func activate(_ tab: ProbeTab, previous: ProbeTab?) {
        for other in window.tabs { other.isSelectedTab = other === tab }
        window.active = tab
        controller.didActivateTab(tab, previousActiveTab: previous)
        controller.didSelectTabs([tab])
    }

    func close(_ tab: ProbeTab) {
        window.tabs.removeAll { $0 === tab }
        tabs.removeAll { $0 === tab }
        controller.didCloseTab(tab, windowIsClosing: false)
    }

    func unloadAll() throws {
        // Unloading twice reports NotLoaded; only loaded contexts unload.
        for context in contexts where context.isLoaded { try controller.unload(context) }
        contexts.removeAll()
    }
}

@MainActor
func run(base: String, fixtures: URL) async throws {
    // ------------------------------------------------------------------ X01
    let webExtension = try await WKWebExtension(
        resourceBaseURL: fixtures.appendingPathComponent("test-ext"))
    try expect(webExtension.manifestVersion == 3, "fixture must parse as manifest version 3")
    try expect(webExtension.errors.isEmpty, "fixture must parse without errors, got \(webExtension.errors)")
    try expect(webExtension.displayName == "FishKit Extension Probe", "unexpected display name")
    try expect(webExtension.displayVersion == "1.0.0", "unexpected display version")
    try expect(webExtension.hasBackgroundContent && !webExtension.hasPersistentBackgroundContent,
               "MV3 background must be non-persistent")
    try expect(webExtension.hasInjectedContent && webExtension.hasOptionsPage,
               "fixture must declare content and options")

    let host = ProbeHost()
    let context = try host.load(webExtension, identifier: "fishkit-probe",
                                grant: ["http://127.0.0.1/*"], deny: ["http://localhost/*"],
                                permissions: webExtension.requestedPermissions)
    try expect(context.currentPermissions == webExtension.requestedPermissions,
               "granted permissions must match the request, got \(context.currentPermissions.map(\.rawValue).sorted())")
    try expect(context.uniqueIdentifier == "fishkit-probe", "identifier must be stable")
    try expect(host.controller.extensionContexts.count == 1, "exactly one loaded context")
    try expect(context.hasAccess(to: URL(string: "http://127.0.0.1/reef")!), "permitted host must be granted")
    try expect(!context.hasAccess(to: URL(string: "http://localhost/reef")!), "denied host must stay denied")
    try expect(context.optionsPageURL?.host == "fishkit-probe", "options URL must use the fixture base URL")

    // A second context on the same controller: distinct base URLs coexist,
    // and reloading one reports AlreadyLoaded instead of duplicating it.
    let duplicate = try host.load(webExtension, identifier: "fishkit-probe-duplicate")
    try expect(host.controller.extensionContexts.count == 2, "two distinct contexts must coexist")
    try expect(duplicate.baseURL.host == "fishkit-probe-duplicate", "duplicate needs its own base URL")
    do {
        try host.controller.load(duplicate)
        throw ProbeFailure.unexpected("reloading a loaded context should fail")
    } catch let error as NSError {
        try expect(error.domain == WKWebExtensionContext.errorDomain, "duplicate load error domain")
        try expect(error.code == WKWebExtensionContext.Error.alreadyLoaded.rawValue,
                   "duplicate load must report AlreadyLoaded")
    }
    try host.controller.unload(duplicate)
    try expect(!duplicate.isLoaded, "unloaded context must report unloaded")

    // An invalid manifest reports useful entries instead of throwing; a
    // missing resource throws in the extension's own error domain.
    let broken = try await WKWebExtension(
        resourceBaseURL: fixtures.appendingPathComponent("test-ext-invalid"))
    let codes = broken.errors.map { ($0 as NSError).code }
    try expect(codes.contains(WKWebExtension.Error.invalidBackgroundPersistence.rawValue),
               "invalid fixture must report the persistent background entry, got \(codes)")
    do {
        _ = try await WKWebExtension(resourceBaseURL: fixtures.appendingPathComponent("absent"))
        throw ProbeFailure.unexpected("a missing manifest should throw")
    } catch let error as NSError {
        try expect(error.domain == WKWebExtension.errorDomain, "missing manifest error domain")
    }
    print("Passed X01 stable identity, one context per load, explicit grant and denial")

    // ------------------------------------------------------------------ X02
    // The fixture server answers both loopback hosts, so the two hosts are
    // real origins rather than path labels.
    let alternate = base.replacingOccurrences(of: "127.0.0.1", with: "localhost")
    let (allowedTab, allowedPage) = host.open(at: URL(string: "\(base)/ext/allowed?run=alpha")!)
    host.activate(allowedTab, previous: nil)

    // Control: the same page in a context with no granted pattern at all.
    let bare = ProbeHost()
    _ = try bare.load(webExtension, identifier: "fishkit-ungranted")
    let (ungrantedTab, ungrantedPage) = bare.open(at: URL(string: "\(base)/ext/allowed?run=ungranted")!)
    bare.activate(ungrantedTab, previous: nil)
    try await until("ungranted page finishes loading") {
        ungrantedPage.url != nil && !ungrantedPage.isLoading
    }
    try await until("ungranted page stays unmarked") {
        let value = try await text(ungrantedPage, "document.documentElement.dataset.fishkitMarker ?? \"missing\"")
        return value == "missing" || value == "content"
    }
    let ungrantedMarker = try await text(ungrantedPage, "document.documentElement.dataset.fishkitMarker ?? \"missing\"")
    try expect(ungrantedMarker == "missing", "an ungranted context must inject nothing, got \(ungrantedMarker)")
    try bare.unloadAll()

    try await until("content marker on the permitted origin") {
        try await text(allowedPage, "document.documentElement.dataset.fishkitMarker ?? \"\"") == "content"
    }
    try await until("worker reply on the permitted origin") {
        let reply = try await text(allowedPage, "document.documentElement.dataset.fishkitReply ?? \"\"")
        return reply.contains("marker-ack") && reply.contains("\"run\":\"alpha\"")
    }
    let reply = try await text(allowedPage, "document.documentElement.dataset.fishkitReply ?? \"\"")
    try expect(reply.contains("fishkit-probe"), "worker reply must carry the stable runtime id: \(reply)")
    try await until("action badge reflects the nonce") { host.delegate.actionUpdates.contains("alpha") }
    try expect(context.action(for: allowedTab)?.badgeText == "alpha", "badge must carry the run nonce")

    // A second tab on the denied host must not be injected, and switching to
    // it must not rewrite the first tab's reply.
    let (deniedTab, deniedPage) = host.open(at: URL(string: "\(alternate)/ext/denied?run=beta")!)
    host.activate(deniedTab, previous: allowedTab)
    try await until("denied page finishes loading") {
        deniedPage.url != nil && !deniedPage.isLoading
    }
    try await Task.sleep(for: .milliseconds(300))
    let deniedMarker = try await text(deniedPage, "document.documentElement.dataset.fishkitMarker ?? \"missing\"")
    try expect(deniedMarker == "missing", "denied host must not receive the content script, got \(deniedMarker)")
    let firstReply = try await text(allowedPage, "document.documentElement.dataset.fishkitReply ?? \"\"")
    try expect(firstReply.contains("alpha"), "switching tabs must not rewrite the first tab's reply")

    // Full round trip: content script -> worker -> host app -> worker ->
    // content script, over both app channels. WebKit reaches the app only
    // through native messaging, so the worker uses sendNativeMessage and
    // connectNative; both need the granted nativeMessaging permission.
    host.activate(allowedTab, previous: deniedTab)
    try await until("worker sends a native message to the app") {
        !host.delegate.appMessages.isEmpty
    }
    try expect(host.delegate.appMessages.contains { $0.hasPrefix("fishkit:") && $0.contains("worker-ready") },
               "worker must message the host app as the fishkit application: \(host.delegate.appMessages)")
    try await until("worker reports the app round trip to the page") {
        let value = try await text(allowedPage, "document.documentElement.dataset.fishkitNotify ?? \"\"")
        return value.contains("app-reply") && value.contains("port-reply")
    }
    let notification = try await text(allowedPage, "document.documentElement.dataset.fishkitNotify ?? \"\"")
    try expect(notification.contains("\"oneShot\":\"{\\\"type\\\":\\\"app-reply\\\"}\""),
               "worker must record the app's one-shot reply: \(notification)")
    try expect(host.delegate.portMessages.contains { $0.contains("alpha") },
               "the message port must carry the run nonce to the app: \(host.delegate.portMessages)")
    print("Passed X02 per-tab nonces, worker round trip, denied host and tab activation")

    // ------------------------------------------------------------------ X03
    // The worker rewrote the action title with the run nonce. WebKit exposes
    // that update through the context's action objects; the pre-load
    // manifest label stays available on WKWebExtension.
    let action = context.action(for: allowedTab)
    try expect(action?.label == "FishKit Probe alpha",
               "action title must reflect the worker update, got \(action?.label ?? "nil")")
    try expect(webExtension.displayActionLabel == "FishKit Probe",
               "manifest action label must stay readable, got \(webExtension.displayActionLabel ?? "nil")")
    // WebKit resolves every tab's action to the context's current action
    // properties, so the worker's title update is visible from any tab.
    // Per-tab titles need a tabId in the worker's action call.
    try expect(context.action(for: deniedTab)?.label == "FishKit Probe alpha",
               "action properties are context-wide, got \(context.action(for: deniedTab)?.label ?? "nil")")
    try expect(context.action(for: nil)?.label == "FishKit Probe alpha",
               "the default action must show the update, got \(context.action(for: nil)?.label ?? "nil")")
    try expect(action?.presentsPopup == true, "action must declare a popup")
    try expect(action?.icon(for: CGSize(width: 16, height: 16)) != nil, "action icon must load")
    try expect(webExtension.actionIcon(for: CGSize(width: 16, height: 16)) != nil, "extension icon must load")
    context.performAction(for: allowedTab)
    try await until("popup request reaches the app") { !host.delegate.popupRequests.isEmpty }
    try expect(host.delegate.popupRequests.first?.hasPrefix("FishKit Probe") == true,
               "popup request must name the action: \(host.delegate.popupRequests)")
    let popup = context.action(for: allowedTab)?.popupWebView
    try expect(popup != nil, "popup web view must exist")
    try await until("popup reports its identity") {
        let value = try await text(popup!, "document.getElementById(\"status\")?.textContent ?? \"\"")
        return value.hasPrefix("popup:fishkit-probe")
    }
    let popupText = try await text(popup!, "document.getElementById(\"status\")?.textContent ?? \"\"")
    try expect(popupText.contains("FishKit Extension Probe"), "popup must see the manifest name: \(popupText)")

    // Options page in a tab, using the configuration WebKit supplies.
    let optionsURL = context.optionsPageURL
    let optionsConfiguration = context.webViewConfiguration
    try expect(optionsURL != nil && optionsConfiguration != nil, "options page needs a URL and configuration")
    let optionsPage = WKWebView(frame: CGRect(x: 0, y: 0, width: 600, height: 400),
                                configuration: optionsConfiguration!)
    let optionsTab = ProbeTab(optionsPage)
    optionsTab.hostWindow = host.window
    host.window.tabs.append(optionsTab)
    host.tabs.append(optionsTab)
    host.controller.didOpenTab(optionsTab)
    optionsPage.load(URLRequest(url: optionsURL!))
    try await until("options page loads in a tab") {
        let value = try await text(optionsPage, "document.getElementById(\"status\")?.textContent ?? \"\"")
        return value.hasPrefix("options:fishkit-probe")
    }
    let optionsText = try await text(optionsPage, "document.getElementById(\"status\")?.textContent ?? \"\"")
    try expect(optionsText.contains("1.0.0"), "options page must see the manifest version: \(optionsText)")

    // An extension-requested tab arrives through the controller delegate.
    // The page's main world has no chrome namespace, so the request is
    // relayed by the content script to the worker, which owns tabs.create.
    try await until("worker relays an extension tab request") {
        let value = try await text(allowedPage, "document.documentElement.dataset.fishkitOpenTab ?? \"\"")
        return !value.isEmpty
    }
    let openTab = try await text(allowedPage, "document.documentElement.dataset.fishkitOpenTab ?? \"\"")
    try expect(openTab.contains("run=alpha-opened"), "extension tab request must carry its URL: \(openTab)")
    try await until("extension tab request reaches the app") { !host.delegate.openedTabs.isEmpty }
    try expect(host.delegate.openedTabs.allSatisfy { $0.contains("run=alpha-opened") },
               "extension tab request must carry its URL: \(host.delegate.openedTabs)")
    print("Passed X03 action icon, popup, options tab and extension-requested tab")

    // ------------------------------------------------------------------ X04
    let openBeforeUnload = host.tabs.count
    for tab in host.tabs { host.close(tab) }
    try expect(host.window.tabs.isEmpty, "closing tabs must empty the window")
    try host.unloadAll()
    try expect(host.controller.extensionContexts.isEmpty, "unloading must empty the controller")
    try expect(openBeforeUnload >= 3, "probe must have exercised at least three tabs")

    // Reload: a fresh host, context and page must produce the marker again.
    // The identifier must differ from the live one; two contexts sharing a
    // uniqueIdentifier collide and the second worker never starts.
    let fresh = ProbeHost()
    let reloaded = try fresh.load(webExtension, identifier: "fishkit-probe-reload",
                                  grant: ["http://127.0.0.1/*"], deny: ["http://localhost/*"],
                                  permissions: webExtension.requestedPermissions)
    let (reloadedTab, reloadedPage) = fresh.open(at: URL(string: "\(base)/ext/allowed?run=delta")!)
    fresh.activate(reloadedTab, previous: nil)
    try await until("marker after reload") {
        try await text(reloadedPage, "document.documentElement.dataset.fishkitMarker ?? \"\"") == "content"
    }
    try await until("worker reply after reload") {
        let value = try await text(reloadedPage, "document.documentElement.dataset.fishkitReply ?? \"\"")
        return value.contains("delta")
    }
    try expect(reloaded.isLoaded, "reloaded context must stay loaded")

    // Disabled: the same URL in a page whose configuration carries no
    // extension controller must stay unmarked.
    let disabledConfiguration = WKWebViewConfiguration()
    disabledConfiguration.websiteDataStore = .nonPersistent()
    let disabled = WKWebView(frame: CGRect(x: 0, y: 0, width: 400, height: 300),
                             configuration: disabledConfiguration)
    disabled.load(URLRequest(url: URL(string: "\(base)/ext/allowed?run=epsilon")!))
    try await until("disabled page finishes") { disabled.url != nil && !disabled.isLoading }
    let disabledMarker = try await text(disabled, "document.documentElement.dataset.fishkitMarker ?? \"missing\"")
    try expect(disabledMarker == "missing", "a page without the extension must stay unmarked")
    try fresh.unloadAll()

    // Reusing an identifier after its context unloaded. The content script
    // still runs, but WebKit starts the new worker without the `chrome`
    // and `browser` namespaces, so nothing answers. The extension registry
    // must mint a fresh identifier for every load, not recycle one.
    let reusedHost = ProbeHost()
    let reused = try reusedHost.load(webExtension, identifier: "fishkit-probe",
                                     grant: ["http://127.0.0.1/*"], deny: ["http://localhost/*"],
                                     permissions: webExtension.requestedPermissions)
    let (reusedTab, reusedPage) = reusedHost.open(at: URL(string: "\(base)/ext/allowed?run=zeta")!)
    reusedHost.activate(reusedTab, previous: nil)
    try await until("reused identifier page finishes") { reusedPage.url != nil && !reusedPage.isLoading }
    try await until("reused identifier worker failure") {
        reused.errors.contains { $0.localizedDescription.contains("background content failed") }
    }
    let reusedMarker = try await text(reusedPage, "document.documentElement.dataset.fishkitMarker ?? \"missing\"")
    try expect(reusedMarker == "content", "a reused identifier must still inject: \(reusedMarker)")
    let reusedReply = try await text(reusedPage, "document.documentElement.dataset.fishkitReply ?? \"none\"")
    try expect(reusedReply == "none", "a reused identifier must not reach its worker: \(reusedReply)")
    try expect(reused.errors.contains { $0.localizedDescription.contains("background content failed") },
               "a reused identifier must report the worker failure: \(reused.errors)")
    try reusedHost.unloadAll()
    print("Passed X04 unload, reload, reused identifier and disabled-page repeat")
}

@main
struct Extensions {
    @MainActor
    static func main() async {
        let arguments = CommandLine.arguments
        guard arguments.count == 3 else {
            print("Usage: check-extensions BASE_URL FIXTURES_DIR")
            exit(2)
        }
        do {
            try await run(base: arguments[1], fixtures: URL(fileURLWithPath: arguments[2], isDirectory: true))
        } catch let failure as ProbeFailure {
            print("Extension probe failed: \(failure)")
            exit(1)
        } catch {
            print("Extension probe failed: \(error)")
            exit(1)
        }
    }
}
