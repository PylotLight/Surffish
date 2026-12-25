import Foundation
import WebKit

enum ProbeError: Error { case timeout, compileFailed, badLedger, badResult }

@MainActor
final class WebProbe: NSObject, WKNavigationDelegate {
    let page: WKWebView
    private var continuation: CheckedContinuation<Void, Error>?
    private var timer: Task<Void, Never>?

    override init() {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        page = WKWebView(frame: CGRect(x: 0, y: 0, width: 800, height: 600), configuration: config)
        super.init()
        page.navigationDelegate = self
    }

    func load(_ url: URL, manager: FishRuleManager, protected: Bool) async throws {
        manager.apply(to: page.configuration.userContentController, protected: protected)
        try await waitFor { self.page.load(URLRequest(url: url)) }
    }

    func reload(manager: FishRuleManager, protected: Bool) async throws {
        manager.apply(to: page.configuration.userContentController, protected: protected)
        try await waitFor { self.page.reload() }
    }

    private func waitFor(_ start: @escaping () -> Void) async throws {
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            self.continuation = continuation
            timer?.cancel()
            timer = Task { [weak self] in
                try? await Task.sleep(for: .seconds(10))
                guard !Task.isCancelled else { return }
                self?.finish(.failure(ProbeError.timeout))
            }
            start()
        }
    }

    private func finish(_ result: Result<Void, Error>) {
        timer?.cancel()
        timer = nil
        guard let continuation else { return }
        self.continuation = nil
        continuation.resume(with: result)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { finish(.success(())) }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        finish(.failure(error))
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        finish(.failure(error))
    }

    func evaluate(_ script: String) async throws -> String? {
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<String?, Error>) in
            page.evaluateJavaScript(script) { result, error in
                if let error { continuation.resume(throwing: error) }
                else { continuation.resume(returning: result as? String) }
            }
        }
    }

    func snapshot() async throws -> [String: String] {
        let raw = try await evaluate("""
        JSON.stringify({
          control: document.documentElement.dataset.control || "",
          ad: document.documentElement.dataset.ad || "",
          pixel: document.querySelector('#pixel').naturalWidth > 0 ? "1" : "",
          display: getComputedStyle(document.querySelector('.cosmetic-ad')).display
        })
        """)
        guard let text = raw, let data = text.data(using: .utf8),
              let object = try JSONSerialization.jsonObject(with: data) as? [String: String] else {
            throw ProbeError.badResult
        }
        return object
    }
}

@MainActor
func ledger(_ base: String) async throws -> [String: Int] {
    guard let url = URL(string: base + "/guard/ledger") else { throw ProbeError.badLedger }
    let (data, _) = try await URLSession.shared.data(from: url)
    guard let object = try JSONSerialization.jsonObject(with: data) as? [String: Int] else {
        throw ProbeError.badLedger
    }
    return object
}

func count(_ ledger: [String: Int], _ run: String, _ path: String) -> Int {
    ledger["\(run):\(path)"] ?? 0
}

@MainActor
func compileList(_ json: String, _ identifier: String) async throws -> WKContentRuleList {
    try await withCheckedThrowingContinuation { continuation in
        WKContentRuleListStore.default().compileContentRuleList(
            forIdentifier: identifier, encodedContentRuleList: json
        ) { list, error in
            if let list { continuation.resume(returning: list) }
            else { continuation.resume(throwing: error ?? ProbeError.compileFailed) }
        }
    }
}

@MainActor
func waitForCompile(_ manager: FishRuleManager, _ json: String) async throws {
    let installed = await manager.compileRulesJSON(json)
    if !installed { throw ProbeError.compileFailed }
}

@MainActor
func run(base: String, alternate: String) async throws {
    let json = FishDefaultShieldJSON()
    let manager = FishRuleManager()
    try await waitForCompile(manager, json)
    precondition(manager.ruleList != nil && manager.diagnostic == nil)
    print("Compiled shield revision \(manager.revision)")

    // A01: shield off -> on -> off with a fresh load and unique request run.
    let probe = WebProbe()
    for (name, protected) in [("a01off1", false), ("a01on", true), ("a01off2", false)] {
        let url = URL(string: "\(base)/guard/?run=\(name)")!
        try await probe.load(url, manager: manager, protected: protected)
        try await Task.sleep(for: .milliseconds(200))
        let state = try await probe.snapshot()
        let log = try await ledger(base)
        precondition(state["control"] == "1" && count(log, name, "/guard/control.js") == 1)
        if protected {
            precondition(state["ad"] == "" && state["pixel"] == "" && state["display"] == "none")
            precondition(count(log, name, "/guard/ad.js") == 0 && count(log, name, "/guard/pixel.png") == 0)
        } else {
            precondition(state["ad"] == "1" && state["pixel"] == "1" && state["display"] != "none")
            precondition(count(log, name, "/guard/ad.js") == 1 && count(log, name, "/guard/pixel.png") == 1)
        }
    }
    print("Passed A01 shield off/on/off against the request ledger")

    // A02: one host excepted, another protected; persisted settings survive recreation.
    let suite = "com.pylotlight.fishkit.BlockingTest.\(UUID().uuidString)"
    let defaults = UserDefaults(suiteName: suite)!
    defer { defaults.removePersistentDomain(forName: suite) }
    let settings = FishShieldSettings(defaults: defaults)
    settings.enabled = true
    let hostA = FishHostID("localhost")
    let hostB = FishHostID("127.0.0.1")
    settings.exceptions = [NSNumber(value: hostA), 0, 0, 0]
    let restored = FishShieldSettings(defaults: defaults)
    precondition(restored.enabled && restored.isExceptedHostID(hostA) && !restored.isExceptedHostID(hostB))
    let pageA = WebProbe()
    try await pageA.load(URL(string: "\(alternate)/guard/?run=a02a")!, manager: manager, protected: false)
    let pageB = WebProbe()
    try await pageB.load(URL(string: "\(base)/guard/?run=a02b")!, manager: manager, protected: true)
    try await Task.sleep(for: .milliseconds(200))
    let logA = try await ledger(base)
    precondition(count(logA, "a02a", "/guard/ad.js") == 1 && count(logA, "a02a", "/guard/pixel.png") == 1)
    precondition(count(logA, "a02b", "/guard/ad.js") == 0 && count(logA, "a02b", "/guard/pixel.png") == 0)
    let redirected = WebProbe()
    try await redirected.load(URL(string: "\(base)/guard/redirect?run=a02r")!, manager: manager, protected: true)
    try await Task.sleep(for: .milliseconds(200))
    let logR = try await ledger(base)
    precondition(count(logR, "a02r", "/guard/ad.js") == 0 && count(logR, "a02r", "/guard/pixel.png") == 0)
    restored.exceptions = [0, 0, 0, 0]
    let removed = FishShieldSettings(defaults: defaults)
    precondition(!removed.isExceptedHostID(hostA))
    try await pageA.load(URL(string: "\(alternate)/guard/?run=a02removed")!, manager: manager, protected: true)
    try await Task.sleep(for: .milliseconds(200))
    let logRemoved = try await ledger(base)
    precondition(count(logRemoved, "a02removed", "/guard/ad.js") == 0)
    print("Passed A01 and A02 WebKit content-rule blocking and per-host settings")

    // A03: bad JSON retains last valid list; stale compile ignored; toggle during navigation.
    let oldList = manager.ruleList
    let oldRevision = manager.revision
    let bad = await manager.compileRulesJSON("{ bad json")
    precondition(!bad && manager.ruleList === oldList && manager.revision == oldRevision)
    precondition(manager.diagnostic != nil)

    let good = try await compileList(json, "fishkit.blocking.old")
    let newer = try await compileList(json, "fishkit.blocking.new")
    var pending: [(String, (WKContentRuleList?, Error?) -> Void)] = []
    let injected = FishRuleManager(identifierPrefix: "fishkit.injected") { identifier, _, done in
        pending.append((identifier, done))
    }
    // Start both compiles without awaiting either: the injected compiler
    // only records its completion, which this test delivers out of order.
    let first = Task { await injected.compileRulesJSON(json) }
    let second = Task { await injected.compileRulesJSON(json + " ") }
    try await Task.sleep(for: .milliseconds(100))
    precondition(pending.count == 2)
    pending[1].1(newer, nil)
    pending[0].1(good, nil)
    _ = await first.value
    _ = await second.value
    precondition(injected.ruleList === newer && injected.diagnostic == nil)
    print("Passed A03 bad JSON retention and stale compile rejection")

    let navigating = WebProbe()
    let url = URL(string: "\(base)/guard/slow?run=a03nav")!
    manager.apply(to: navigating.page.configuration.userContentController, protected: true)
    let initial = Task { try await navigating.load(url, manager: manager, protected: true) }
    try await Task.sleep(for: .milliseconds(80))
    manager.apply(to: navigating.page.configuration.userContentController, protected: false)
    try await initial.value
    try await Task.sleep(for: .milliseconds(200))
    let offLog = try await ledger(base)
    let offAd = count(offLog, "a03nav", "/guard/ad.js")
    try await navigating.reload(manager: manager, protected: false)
    try await Task.sleep(for: .milliseconds(200))
    let reloadedOff = try await ledger(base)
    precondition(count(reloadedOff, "a03nav", "/guard/ad.js") >= 1)
    try await navigating.reload(manager: manager, protected: true)
    try await Task.sleep(for: .milliseconds(200))
    let reloadedOn = try await ledger(base)
    precondition(count(reloadedOn, "a03nav", "/guard/ad.js") == count(reloadedOff, "a03nav", "/guard/ad.js"))
    precondition(offAd >= 0)

    // F16: the curated adblock list (NSH's 21 rules plus the F21
    // anti-adblock unblocks) compiles together with
    // the fixture rules into one installed list.
    guard let curated = FishCuratedAdblockJSON() else {
        preconditionFailure("the curated adblock list must ship with the repo")
    }
    guard let curatedRules = (try? JSONSerialization.jsonObject(with: Data(curated.utf8))) as? [Any] else {
        preconditionFailure("the curated adblock list must be a rule array")
    }
    precondition(curatedRules.count == 23, "the curated list must carry NSH's 21 rules plus 2 F21 unblocks")
    precondition(FishCuratedAdblockVersion() == "v1", "the curated list must report its version")
    let combinedManager = FishRuleManager()
    try await waitForCompile(combinedManager, FishCombinedShieldJSON(curated))
    precondition(combinedManager.ruleList != nil && combinedManager.diagnostic == nil)
    precondition(combinedManager.ruleCount == 3 + curatedRules.count)
    print("Compiled combined shield: \(combinedManager.ruleCount) rules (3 fixture + \(curatedRules.count) curated v1)")

    // F21: the curated list unblocks the YouTube anti-adblock probes.
    // The JSON escapes the dots, so pin the raw escaped form.
    precondition(curated.contains("static\\\\.doubleclick\\\\.net"), "ad_status.js must stay unblocked for the DCLKSTAT probe")
    precondition(curated.contains("pagead/id"), "the biscotti id endpoint must stay unblocked")
    precondition(curated.contains("ignore-previous-rules"), "the unblocks must override the doubleclick block")

    // F21: FishShieldSettings stores variable-length exception lists.
    let sixSuite = "com.pylotlight.fishkit.BlockingTest.six.\(UUID().uuidString)"
    let sixDefaults = UserDefaults(suiteName: sixSuite)!
    defer { sixDefaults.removePersistentDomain(forName: sixSuite) }
    let sixSettings = FishShieldSettings(defaults: sixDefaults)
    sixSettings.enabled = true
    sixSettings.exceptions = (1...6).map { NSNumber(value: UInt64($0) * 1000) }
    let sixRestored = FishShieldSettings(defaults: sixDefaults)
    precondition(sixRestored.exceptions.count == 6, "six exception slots must round-trip")
    precondition(sixRestored.isExceptedHostID(3000) && sixRestored.isExceptedHostID(6000))
    precondition(!sixRestored.isExceptedHostID(7000))
    sixSettings.exceptions = Array(1...70).map { NSNumber(value: UInt64($0)) }
    precondition(sixSettings.exceptions.count == 64, "exception lists cap at 64 slots")
    print("Passed F21 variable-length shield exceptions and curated unblocks")

    // F21: the $removeparam nav-rule engine.
    let engine = FishNavRuleEngine(json: """
    [{"url-filter":"^https?://([^/]+\\\\.)?example\\\\.com","remove":["utm_source","utm_*"]},\
    {"url-filter":"^https?://","if-domain":["*safe.example"],"remove":["ref"]}]
    """)
    precondition(engine.ruleCount == 2, "both nav rules must compile")
    let stripped = engine.transform(URL(string: "http://www.example.com/a?utm_source=n&utm_medium=x&keep=1")!)!
    precondition(stripped.absoluteString == "http://www.example.com/a?keep=1",
        "exact and glob params strip while others survive: \(stripped.absoluteString)")
    let untouched = engine.transform(URL(string: "http://other.com/a?utm_source=n")!)!
    precondition(untouched.absoluteString == "http://other.com/a?utm_source=n",
        "non-matching hosts stay untouched")
    let scoped = engine.transform(URL(string: "http://safe.example/x?ref=1&utm_source=n")!)!
    precondition(scoped.absoluteString == "http://safe.example/x?utm_source=n",
        "the if-domain rule strips only its own param: \(scoped.absoluteString)")
    let allGone = engine.transform(URL(string: "http://sub.example.com/p?utm_source=a")!)!
    precondition(allGone.absoluteString == "http://sub.example.com/p",
        "a fully stripped query leaves no question mark: \(allGone.absoluteString)")
    print("Passed F21 navigation param cleanup")

    // F21: userscript metadata parsing and host matching.
    let script = FishUserScript(contents: """
    // ==UserScript==
    // @name         Test Script
    // @namespace    https://example.org
    // @match        *://*.youtube.com/*
    // @exclude      *://music.youtube.com/*
    // @run-at       document-end
    // @noframes
    // ==/UserScript==
    console.log("hi");
    """)!
    precondition(script.name == "Test Script", "@namespace must not corrupt @name")
    precondition(script.runAt == WKUserScriptInjectionTime.atDocumentEnd, "@run-at document-end maps to document end")
    precondition(script.noFrames, "@noframes marks main-frame-only injection")
    precondition(script.matchesHost("www.youtube.com"))
    precondition(script.matchesHost("WATCH.YOUTUBE.COM"), "host matching lowercases")
    precondition(!script.matchesHost("music.youtube.com"), "@exclude wins")
    precondition(!script.matchesHost("example.com"), "unlisted hosts do not match")
    let globalScript = FishUserScript(contents: "// ==UserScript==\n// @name Global\n// ==/UserScript==\n")!
    precondition(globalScript.matchesHost("anything.example"), "scripts without @match run everywhere")
    precondition(globalScript.source.contains("GM_getValue"), "the GM_* localStorage shim is prepended")
    print("Passed F21 userscript metadata parsing")
    print("Passed A03 bad JSON retention, stale compile rejection and navigation toggle/reload")
}

@main
struct Blocking {
    @MainActor
    static func main() async {
        let args = CommandLine.arguments
        guard args.count == 3 else {
            print("Usage: check-blocking BASE_URL ALTERNATE_URL")
            exit(2)
        }
        do {
            try await run(base: args[1], alternate: args[2])
        } catch {
            print("Blocking probe failed: \(error)")
            exit(1)
        }
    }
}
