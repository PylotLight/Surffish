import AppKit
import Foundation
import WebKit

// F5 probe: load the pinned local packages unmodified, open one fixture tab
// each, then classify action/popup/options and DNR availability. Human-only
// vault, passkey and store claims stay out of this binary.

enum RealProbeFailure: Error { case timeout(String), unexpected(String) }

@MainActor
func expect(_ condition: Bool, _ what: String) throws {
    guard condition else { throw RealProbeFailure.unexpected(what) }
}

@MainActor
func until(_ what: String, timeout: TimeInterval = 30,
           _ check: @MainActor () async throws -> Bool) async throws {
    let deadline = Date().addingTimeInterval(timeout)
    while !(try await check()) {
        guard Date() < deadline else { throw RealProbeFailure.timeout(what) }
        try await Task.sleep(for: .milliseconds(50))
    }
}

@MainActor
func text(_ page: WKWebView, _ source: String) async throws -> String {
    guard let value = try await page.evaluateJavaScript(source) as? String else {
        throw RealProbeFailure.unexpected("evaluateJavaScript returned no string")
    }
    return value
}

@MainActor
final class RealTab: NSObject, WKWebExtensionTab {
    let view: WKWebView
    weak var hostWindow: RealWindow?
    var isSelectedTab = false
    var activationCount = 0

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
        activationCount += 1
        completionHandler(nil)
    }
    func close(for context: WKWebExtensionContext, completionHandler: ((any Error)?) -> Void) {
        hostWindow?.tabs.removeAll { $0 === self }
        completionHandler(nil)
    }
}

@MainActor
final class RealWindow: NSObject, WKWebExtensionWindow {
    var tabs: [RealTab] = []
    weak var active: RealTab?

    func tabs(for context: WKWebExtensionContext) -> [any WKWebExtensionTab] { tabs }
    func activeTab(for context: WKWebExtensionContext) -> (any WKWebExtensionTab)? { active }
    func windowType(for context: WKWebExtensionContext) -> WKWebExtension.WindowType { .normal }
    func isPrivate(for context: WKWebExtensionContext) -> Bool { false }
    func frame(for context: WKWebExtensionContext) -> CGRect { CGRect(x: 0, y: 0, width: 1100, height: 760) }
}

@MainActor
final class RealDelegate: NSObject, WKWebExtensionControllerDelegate {
    var popupRequests: [String] = []
    var actionUpdates: [String] = []
    var openedTabs: [String] = []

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
}

@MainActor
final class RealHost {
    let controller = WKWebExtensionController()
    let delegate = RealDelegate()
    let window = RealWindow()
    var tabs: [RealTab] = []
    private var contexts: [WKWebExtensionContext] = []

    init() {
        controller.delegate = delegate
        controller.didOpenWindow(window)
    }

    func load(_ webExtension: WKWebExtension, identifier: String) throws -> WKWebExtensionContext {
        let context = WKWebExtensionContext(for: webExtension)
        context.uniqueIdentifier = identifier
        context.baseURL = URL(string: "webkit-extension://\(identifier)/")!
        context.hasAccessToPrivateData = true
        context.setPermissionStatus(.grantedExplicitly,
                                    for: try WKWebExtension.MatchPattern(string: "http://127.0.0.1/*"))
        context.setPermissionStatus(.deniedExplicitly,
                                    for: try WKWebExtension.MatchPattern(string: "http://localhost/*"))
        try controller.load(context)
        contexts.append(context)
        return context
    }

    func open(at url: URL) -> (RealTab, WKWebView) {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.webExtensionController = controller
        let view = WKWebView(frame: CGRect(x: 0, y: 0, width: 800, height: 600), configuration: configuration)
        let tab = RealTab(view)
        tab.hostWindow = window
        window.tabs.append(tab)
        tabs.append(tab)
        controller.didOpenTab(tab)
        return (tab, view)
    }

    func activate(_ tab: RealTab, previous: RealTab?) {
        for other in window.tabs { other.isSelectedTab = other === tab }
        window.active = tab
        controller.didActivateTab(tab, previousActiveTab: previous)
        controller.didSelectTabs([tab])
    }

    func unloadAll() throws {
        for context in contexts { try controller.unload(context) }
        contexts.removeAll()
    }
}

struct RealResult {
    let name: String
    let path: String
    let version: String
    let manifestVersion: Int
    let errors: [String]
    let permissions: [String]
    let contentModificationRules: Bool
    let actionLabel: String
    let popup: Bool
    let optionsLoaded: Bool
}

@MainActor
func probe(base: String, name: String, directory: URL) async throws -> RealResult {
    let webExtension = try await WKWebExtension(resourceBaseURL: directory)
    let host = RealHost()
    let identifier = "fishkit.\(name)"
    let context = try host.load(webExtension, identifier: identifier)
    let (tab, page) = host.open(at: URL(string: "\(base)/ext/allowed?run=\(name)")!)
    page.load(URLRequest(url: URL(string: "\(base)/ext/allowed?run=\(name)")!))
    host.activate(tab, previous: nil)
    try await until("\(name) page load") { page.url != nil && !page.isLoading }

    let action = context.action(for: tab)
    let label = action?.label ?? ""
    let popup = action?.presentsPopup == true
    if popup {
        context.performAction(for: tab)
        try await until("\(name) popup request") { !host.delegate.popupRequests.isEmpty }
        let popupView = action?.popupWebView
        try expect(popupView != nil, "\(name) popup web view missing")
    }

    var optionsLoaded = false
    if let optionsURL = context.optionsPageURL, let configuration = context.webViewConfiguration {
        let optionsPage = WKWebView(frame: CGRect(x: 0, y: 0, width: 600, height: 400), configuration: configuration)
        let optionsTab = RealTab(optionsPage)
        optionsTab.hostWindow = host.window
        host.window.tabs.append(optionsTab)
        host.tabs.append(optionsTab)
        host.controller.didOpenTab(optionsTab)
        optionsPage.load(URLRequest(url: optionsURL))
        try await until("\(name) options load") {
            let ready = try await text(optionsPage, "document.readyState")
            return optionsPage.url != nil && !optionsPage.isLoading && ready == "complete"
        }
        optionsLoaded = true
    }

    let errors = webExtension.errors.map { ($0 as NSError).localizedDescription }
    let permissions = webExtension.requestedPermissions.map { String(describing: $0) }.sorted()
    try host.unloadAll()
    print("CLASSIFIED \(name) version=\(webExtension.displayVersion ?? "?") manifest=\(webExtension.manifestVersion) " +
          "errors=\(errors.count) permissions=\(permissions.count) dnr=\(context.hasContentModificationRules) " +
          "action=\"\(label)\" popup=\(popup) options=\(optionsLoaded)")
    return RealResult(name: name, path: directory.path, version: webExtension.displayVersion ?? "?",
                      manifestVersion: Int(webExtension.manifestVersion), errors: errors,
                      permissions: permissions, contentModificationRules: context.hasContentModificationRules,
                      actionLabel: label, popup: popup, optionsLoaded: optionsLoaded)
}

@MainActor
func run(base: String, bramble: URL, uBlock: URL, inventory: URL) async throws {
    try checkPinnedStoreIDs(inventory: inventory, bramble: bramble)
    let results = [
        try await probe(base: base, name: "bramble", directory: bramble),
        try await probe(base: base, name: "ubolite", directory: uBlock),
    ]
    try expect(results.allSatisfy { $0.manifestVersion == 3 }, "both pinned fixtures must be MV3")
    try expect(results.allSatisfy { $0.actionLabel.isEmpty == false }, "both fixtures must expose an action")
    try expect(results.allSatisfy { $0.popup }, "both fixtures must declare a popup")
    try expect(results.allSatisfy { $0.optionsLoaded }, "both fixtures must load an options page")
    try await runX09(base: base, bramble: bramble, uBlock: uBlock)
    print("Passed X05-X09 headless classification for staged Bramble and uBlock Origin Lite")
}

/// F16: the staged inventory's store IDs must match the host's pinned map,
/// and both must produce NSH's `amo:{guid}` install key. Bramble's pin is
/// its manifest's gecko id, which the stager asserts too — checked here
/// against the staged manifest itself.
@MainActor
func checkPinnedStoreIDs(inventory: URL, bramble: URL) throws {
    guard let data = try? Data(contentsOf: inventory),
          let entries = try JSONSerialization.jsonObject(with: data) as? [String: [String: Any]]
    else {
        throw RealProbeFailure.unexpected("inventory JSON")
    }
    for (name, pinned) in ExtensionHost.pinnedStoreIDs {
        try expect(entries[name] != nil, "inventory must stage \(name)")
        try expect(entries[name]?["id"] as? String == pinned,
                   "\(name) inventory store id must be \(pinned)")
        try expect(ExtensionHost.storeKey(for: name) == "amo:\(pinned)",
                   "\(name) store key must key on the pinned id")
    }
    let manifestURL = bramble.appendingPathComponent("manifest.json")
    guard let manifestData = try? Data(contentsOf: manifestURL),
          let manifest = try JSONSerialization.jsonObject(with: manifestData) as? [String: Any],
          let settings = manifest["browser_specific_settings"] as? [String: Any],
          let gecko = settings["gecko"] as? [String: Any],
          let geckoID = gecko["id"] as? String
    else {
        throw RealProbeFailure.unexpected("bramble manifest gecko id")
    }
    try expect(geckoID == ExtensionHost.pinnedStoreIDs["bramble"],
               "bramble's pinned store id must be its manifest gecko id")
}

@MainActor
func ledger(_ base: String) async throws -> [String: Int] {
    guard let url = URL(string: base + "/guard/ledger") else { throw RealProbeFailure.unexpected("ledger URL") }
    let (data, _) = try await URLSession.shared.data(from: url)
    guard let object = try JSONSerialization.jsonObject(with: data) as? [String: Int] else {
        throw RealProbeFailure.unexpected("ledger JSON")
    }
    return object
}

@MainActor
func count(_ ledger: [String: Int], _ run: String, _ path: String) -> Int {
    ledger["\(run):\(path)"] ?? 0
}

@MainActor
func runX09(base: String, bramble: URL, uBlock: URL) async throws {
    let rules = FishRuleManager()
    _ = await rules.compileRulesJSON(FishDefaultShieldJSON())
    try expect(rules.ruleList != nil, "shield rules must compile for the combined probe")
    let host = RealHost()
    let first = try host.load(try await WKWebExtension(resourceBaseURL: bramble), identifier: "fishkit.combined.bramble")
    let second = try host.load(try await WKWebExtension(resourceBaseURL: uBlock), identifier: "fishkit.combined.ubolite")
    try expect(host.controller.extensionContexts.count == 2, "both extensions must share one controller")
    let (tab, page) = host.open(at: URL(string: "\(base)/guard/?run=combined-on")!)
    host.activate(tab, previous: nil)
    rules.apply(to: page.configuration.userContentController, protected: true)
    page.load(URLRequest(url: URL(string: "\(base)/guard/?run=combined-on")!))
    try await until("combined protected page") { page.url != nil && !page.isLoading }
    try await Task.sleep(for: .milliseconds(200))
    let on = try await ledger(base)
    try expect(count(on, "combined-on", "/guard/control.js") == 1, "control must reach the server")
    try expect(count(on, "combined-on", "/guard/ad.js") == 0, "shield must block with both extensions loaded")

    let labels = [first, second].compactMap { $0.action(for: tab)?.label }
    try expect(labels.count == 2 && Set(labels).count == 2, "extension actions must stay attributable: \(labels)")
    for context in [first, second] { context.performAction(for: tab) }
    try await until("both popups request") { host.delegate.popupRequests.count >= 2 }

    let (offTab, offPage) = host.open(at: URL(string: "\(base)/guard/?run=combined-off")!)
    host.activate(offTab, previous: tab)
    rules.apply(to: offPage.configuration.userContentController, protected: false)
    offPage.load(URLRequest(url: URL(string: "\(base)/guard/?run=combined-off")!))
    try await until("combined unprotected page") { offPage.url != nil && !offPage.isLoading }
    try await Task.sleep(for: .milliseconds(200))
    let off = try await ledger(base)
    try expect(count(off, "combined-off", "/guard/ad.js") == 1, "toggling the shield must restore candidates")
    try host.unloadAll()
    try expect(host.controller.extensionContexts.isEmpty, "combined contexts must unload")
    print("Passed X09 both extensions share a controller; shield toggle stays attributable")
}

@main
struct RealExtensions {
    @MainActor
    static func main() async {
        let arguments = CommandLine.arguments
        guard arguments.count == 5 else {
            print("Usage: check-real-extensions BASE_URL BRAMBLE_DIR UBOLITE_DIR INVENTORY_JSON")
            exit(2)
        }
        do {
            try await run(base: arguments[1],
                          bramble: URL(fileURLWithPath: arguments[2], isDirectory: true),
                          uBlock: URL(fileURLWithPath: arguments[3], isDirectory: true),
                          inventory: URL(fileURLWithPath: arguments[4]))
        } catch {
            print("Real extension probe failed: \(error)")
            exit(1)
        }
    }
}
