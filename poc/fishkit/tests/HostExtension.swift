import Foundation
import WebKit

// F12 headless probe: the shipping Swift-host registry in
// lab/ExtensionHost.swift against the owned fixture. Offscreen tabs, no
// window, no scripted input; every assertion compares an identity, a nonce or
// a recorded callback, so none depends on wall-clock order.

enum HostProbeFailure: Error, CustomStringConvertible {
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
func hostExpect(_ condition: Bool, _ what: String) throws {
    guard condition else { throw HostProbeFailure.unexpected(what) }
}

@MainActor
func hostUntil(_ what: String, timeout: TimeInterval = 30,
               _ check: @MainActor () async throws -> Bool) async throws {
    let deadline = Date().addingTimeInterval(timeout)
    while !(try await check()) {
        guard Date() < deadline else { throw HostProbeFailure.timeout(what) }
        try await Task.sleep(for: .milliseconds(50))
    }
}

@MainActor
func hostText(_ page: WKWebView, _ source: String) async throws -> String {
    guard let value = try await page.evaluateJavaScript(source) as? String else {
        throw HostProbeFailure.unexpected("evaluateJavaScript returned no string")
    }
    return value
}

/// Offscreen page for one attached tab. The view owns the WebKit objects and
/// outlives the adapter, mirroring how the hosts create pages.
@MainActor
final class HostPage {
    let view: WKWebView

    init(controller: WKWebExtensionController?, url: URL,
         configuration: WKWebViewConfiguration? = nil) {
        // A supplied (context) configuration keeps its own data store: the
        // related web view must agree with it or WKWebView traps.
        let built = configuration ?? WKWebViewConfiguration()
        if configuration == nil { built.websiteDataStore = .nonPersistent() }
        if let controller { built.webExtensionController = controller }
        view = WKWebView(frame: CGRect(x: 0, y: 0, width: 800, height: 600),
                         configuration: built)
        view.load(URLRequest(url: url))
    }
}

@MainActor
func probe(base: String, fixtures: URL) async throws {
    let host = ExtensionHost()
    var opened: [String] = []
    host.onOpenTab = { url in opened.append(url?.absoluteString ?? "") }

    let fixture = fixtures.appendingPathComponent("test-ext")
    let context = try await host.load(baseURL: fixture, identifier: "host-probe",
                                      grant: ["http://127.0.0.1/*"],
                                      deny: ["http://localhost/*"])
    try hostExpect(host.isLoaded, "the fixture context must load")
    try hostExpect(context.optionsPageURL?.host == "host-probe-1",
                   "options URL must use the minted identifier: \(String(describing: context.optionsPageURL))")

    // Grant and denial decide injection; both hosts share one registry.
    let alternate = base.replacingOccurrences(of: "127.0.0.1", with: "localhost")
    let allowed = HostPage(controller: host.controller,
                           url: URL(string: "\(base)/ext/allowed?run=host")!)
    let denied = HostPage(controller: host.controller,
                          url: URL(string: "\(alternate)/ext/denied?run=host")!)
    host.attach(id: 1, view: allowed.view)
    host.attach(id: 2, view: denied.view)
    try await hostUntil("allowed page finishes") { !allowed.view.isLoading && allowed.view.url != nil }
    try await hostUntil("denied page finishes") { !denied.view.isLoading && denied.view.url != nil }
    try await hostUntil("allowed content marker") {
        (try await hostText(allowed.view,
                            "document.documentElement.dataset.fishkitMarker ?? \"missing\"")) == "content"
    }
    let run = try await hostText(allowed.view, "document.documentElement.dataset.fishkitRun ?? \"missing\"")
    try hostExpect(run == "host", "the content script must carry the run nonce: \(run)")
    try await hostUntil("worker round trip") {
        (try await hostText(allowed.view,
                            "document.documentElement.dataset.fishkitReply ?? \"none\"")).contains("marker-ack")
    }
    try await hostUntil("both app channels answer") {
        let notify = try await hostText(allowed.view,
                                        "document.documentElement.dataset.fishkitNotify ?? \"none\"")
        return notify.contains("app-reply") && notify.contains("port-reply")
    }
    try await hostUntil("extension tab request resolves") {
        (try await hostText(allowed.view,
                            "document.documentElement.dataset.fishkitOpenTab ?? \"none\"")).contains("\"ok\":true")
    }
    try hostExpect(opened.contains { $0.hasSuffix("run=host-opened") },
                   "the worker's tabs.create must reach the app: \(opened)")
    let deniedMarker = try await hostText(denied.view,
                                          "document.documentElement.dataset.fishkitMarker ?? \"missing\"")
    try hostExpect(deniedMarker == "missing", "a denied host must stay unmarked: \(deniedMarker)")

    // The action presents its popup through the host, not through WebKit alone.
    try hostExpect(context.action(for: nil)?.presentsPopup == true, "the action must declare a popup")
    var requested: [String] = []
    host.onPopupRequest = { action in requested.append(action.label) }
    host.performAction(for: 1)
    try await hostUntil("popup request reaches the host") { !requested.isEmpty }
    try hostExpect(requested.first?.hasPrefix("FishKit Probe") == true,
                   "popup request must name the action: \(requested)")
    guard let popup = host.popupWebView(for: 1) else {
        throw HostProbeFailure.unexpected("the popup web view must exist")
    }
    try await hostUntil("popup reports its identity") {
        (try await hostText(popup, "document.getElementById(\"status\")?.textContent ?? \"\""))
            .hasPrefix("popup:host-probe-1")
    }

    // The options page commits only in a view built over the context's
    // configuration; a plain view reports NSURLError -1008.
    guard let optionsURL = host.optionsURL else {
        throw HostProbeFailure.unexpected("the fixture must declare an options page")
    }
    let options = HostPage(controller: host.controller, url: optionsURL,
                           configuration: context.webViewConfiguration)
    try await hostUntil("the options page commits") { options.view.url?.scheme == "webkit-extension" }
    try hostExpect(options.view.url?.host == "host-probe-1",
                   "the options URL must use the minted identifier: \(String(describing: options.view.url))")

    // Unload and reload mint a fresh identifier: WebKit breaks a recycled one.
    host.unloadAll()
    try hostExpect(!host.isLoaded, "unloadAll must retire the context")
    let second = try await host.load(baseURL: fixture, identifier: "host-probe",
                                     grant: ["http://127.0.0.1/*"],
                                     deny: ["http://localhost/*"])
    try hostExpect(second.optionsPageURL?.host == "host-probe-2",
                   "a reload must mint a fresh identifier: \(String(describing: second.optionsPageURL))")
    let fresh = HostPage(controller: host.controller,
                         url: URL(string: "\(base)/ext/allowed?run=host2")!)
    host.attach(id: 1, view: fresh.view)
    try await hostUntil("the reloaded context injects again") {
        (try await hostText(fresh.view,
                            "document.documentElement.dataset.fishkitMarker ?? \"missing\"")) == "content"
    }
    host.unloadAll()
    print("Passed Host extension registry: grants, denial, app channels, popup and reload")
}

@main
struct HostExtensions {
    @MainActor
    static func main() async {
        let arguments = CommandLine.arguments
        guard arguments.count == 3 else {
            print("Usage: check-host-extensions BASE_URL FIXTURES_DIR")
            exit(2)
        }
        do {
            try await probe(base: arguments[1],
                            fixtures: URL(fileURLWithPath: arguments[2], isDirectory: true))
        } catch {
            print("Host extension probe failed: \(error)")
            exit(1)
        }
    }
}
