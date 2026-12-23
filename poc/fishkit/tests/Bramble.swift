// F16: headless Bramble port probe. Pins the key contract (SFT1 enroll and
// open behind an injected authorizer, cancellation and validation errors),
// the com.pylotlight.surffish.touchid channel routing through the registry
// and the ported bramble_unlock.js body over a synthetic vault form. No
// biometrics, no vault: every seam is injected or synthetic. F19: the keys
// now compile the real ObjC adapter (window/BrambleKeys.m) that both host
// families link, so this probe pins the shipping implementation.
import Foundation
import WebKit

enum BrambleProbeFailure: Error, CustomStringConvertible {
    case timeout(String)
    case unexpected(String)

    var description: String {
        switch self {
        case .timeout(let what): return "timed out waiting for \(what)"
        case .unexpected(let what): return what
        }
    }
}

func expect(_ condition: Bool, _ what: String) throws {
    guard condition else { throw BrambleProbeFailure.unexpected(what) }
}

@MainActor
func hostUntil(_ what: String, timeout: TimeInterval = 30,
               _ check: @MainActor () async throws -> Bool) async throws {
    let deadline = Date().addingTimeInterval(timeout)
    while !(try await check()) {
        guard Date() < deadline else { throw BrambleProbeFailure.timeout(what) }
        try await Task.sleep(for: .milliseconds(50))
    }
}

/// A dictionary-backed secret store: enroll persists, open reads.
final class ScriptStore: NSObject, FishBrambleSecretStore {
    var saved: [String: Data] = [:]
    func saveId(_ identifier: String, secret: Data) throws { saved[identifier] = secret }
    func loadId(_ identifier: String) -> Data? { saved[identifier] }
    func containsId(_ identifier: String) -> Bool { saved[identifier] != nil }
}

/// A Sendable box for the reply: the ObjC block answers on the main queue
/// but its Swift type is unannotated, so the dictionary crosses the
/// continuation boundary boxed rather than raw.
private final class ReplyBox: @unchecked Sendable {
    var value: [String: Any] = [:]
}

/// The ObjC completion API behind the probe's async awaits: the handler
/// answers on the main queue, which the suspending await lets run.
@MainActor
func handle(_ keys: FishBrambleKeys, _ message: [String: Any]) async -> [String: Any] {
    let box = await withCheckedContinuation { (continuation: CheckedContinuation<ReplyBox, Never>) in
        keys.handle(message) { reply in
            let holder = ReplyBox()
            holder.value = (reply as? [String: Any]) ?? [:]
            continuation.resume(returning: holder)
        }
    }
    return box.value
}

/// The synthetic vault form: one master-password field whose submit label
/// the unlock body whitelists, and a submit handler that retires the form.
private func vaultHTML(label: String) -> String {
    """
    <form id="vault"><input type="password" name="masterPassword">\
    <button type="submit" aria-label="\(label)">Go</button></form>\
    <script>document.getElementById("vault").addEventListener("submit", (e) => {\
    e.preventDefault(); document.getElementById("vault").remove(); });</script>
    """
}

/// Keeps the vault windows alive: a released window detaches its view and
/// the layout the unlock body checks disappears with it.
@MainActor
private var vaultWindows: [NSWindow] = []

@MainActor
func loadVault(_ view: WKWebView, html: String) async throws -> String {
    // A detached WKWebView has no layout, so the body's client-rect check
    // would never see the field: mount it in an invisible off-screen window
    // without activating the app or stealing focus.
    NSApplication.shared.setActivationPolicy(.prohibited)
    let rect = NSRect(x: -10000, y: -10000, width: view.frame.width, height: view.frame.height)
    let window = NSWindow(contentRect: rect, styleMask: [.borderless],
                          backing: .buffered, defer: true)
    window.alphaValue = 0
    window.ignoresMouseEvents = true
    window.contentView?.addSubview(view)
    window.orderBack(nil)
    vaultWindows.append(window)
    view.loadHTMLString(html, baseURL: nil)
    // Wait for the commit: url is nil until the document lands, and the
    // unlock body's first check runs against whatever document is live.
    try await hostUntil("vault commits") { view.url != nil }
    return view.url?.absoluteString ?? "about:blank"
}

@MainActor
func run(fixtures: URL) async throws {
    // --- keys: enroll then open behind a scripted authorizer.
    let keys = FishBrambleKeys()
    let store = ScriptStore()
    keys.store = store
    var authorizations: [String] = []
    keys.authorize = { reason, done in
        authorizations.append(reason)
        done(true)
    }
    let salt = Data(repeating: 7, count: 32).base64EncodedString()
    let enrolled = await handle(keys, ["operation": "enroll",
                                       "entries": [["id": "", "salt": salt]]])
    guard let id = enrolled["id"] as? String, let value = enrolled["value"] as? String,
          let idData = Data(base64Encoded: id), idData.count == 36,
          Array(idData.prefix(4)) == [83, 70, 84, 49],
          Data(base64Encoded: value)?.count == 32 else {
        throw BrambleProbeFailure.unexpected("enroll must reply an SFT1 key and secret")
    }
    try expect(authorizations.count == 1, "enroll authorizes exactly once")
    let opened = await handle(keys, ["operation": "open",
                                     "entries": [["id": id, "salt": salt]]])
    try expect((opened["id"] as? String) == id && (opened["value"] as? String) == value,
               "open must reply the stored secret")
    try expect(authorizations.count == 2, "open authorizes again")

    // --- cancellation, validation and the no-match error.
    keys.authorize = { _, done in done(false) }
    let cancelled = await handle(keys, ["operation": "open",
                                        "entries": [["id": id, "salt": salt]]])
    try expect(cancelled["error"] != nil, "a cancelled authorizer answers an error")
    keys.authorize = { _, done in done(true) }
    let cases: [([String: Any], String)] = [
        (["operation": "open", "entries": []], "Invalid Bramble key request."),
        (["operation": "enroll",
          "entries": [["id": "", "salt": salt], ["id": "", "salt": salt]]],
         "Invalid Bramble key request."),
        (["operation": "enroll",
          "entries": [["id": "", "salt": Data(repeating: 1, count: 16).base64EncodedString()]]],
         "Invalid Bramble slot."),
        (["operation": "open",
          "entries": [["id": Data(repeating: 2, count: 36).base64EncodedString(),
                       "salt": salt]]],
         "Invalid Bramble key identifier."),
    ]
    for (message, want) in cases {
        let reply = await handle(keys, message)
        try expect((reply["error"] as? String) == want, "validation must answer \(want)")
    }
    let missing = await handle(keys, ["operation": "open",
                                      "entries": [["id": id,
                                                   "salt": Data(repeating: 9, count: 32)
                                                       .base64EncodedString()]]])
    try expect((missing["error"] as? String)?.hasPrefix("No matching local key") == true,
               "an unstored slot must answer the no-match error")

    // --- the touchid channel routes through the registry; every other app
    // message keeps the fixture's app-reply round trip.
    let host = ExtensionHost()
    host.onTouchID = { message in await handle(keys, message) }
    _ = try await host.load(baseURL: fixtures.appendingPathComponent("test-ext"),
                            identifier: "bramble-probe", grant: ["http://127.0.0.1/*"], deny: [])
    let controller = try requireValue(host.controller)
    let context = try requireValue(host.context)
    let routed = try await host.webExtensionController(
        controller,
        sendMessage: ["operation": "open", "entries": [["id": id, "salt": salt]]],
        toApplicationWithIdentifier: "com.pylotlight.surffish.touchid",
        for: context) as? [String: Any]
    try expect((routed?["id"] as? String) == id, "the touchid channel must reply the key")
    let appReply = try await host.webExtensionController(
        controller, sendMessage: ["type": "ping"],
        toApplicationWithIdentifier: nil, for: context) as? [String: Any]
    try expect((appReply?["type"] as? String) == "app-reply",
               "other app messages keep the app-reply round trip")

    // --- the unlock body over a synthetic vault form.
    let view = WKWebView(frame: CGRect(x: 0, y: 0, width: 400, height: 300))
    let expected = try await loadVault(view, html: vaultHTML(label: "Unlock Vault"))
    let outcome = await host.unlockBramble(in: view, expected: expected, secret: "hunter2")
    try expect(outcome == "unlocked", "a stored secret must unlock the vault form")
    let other = WKWebView(frame: CGRect(x: 0, y: 0, width: 400, height: 300))
    let otherURL = try await loadVault(other, html: vaultHTML(label: "Wrong label"))
    let gated = await host.unlockBramble(in: other, expected: otherURL, secret: "hunter2")
    try expect(gated == "", "a non-whitelisted submit label must gate the body")

    print("Passed Bramble keys, touchid channel routing and the unlock body")
}

/// Local stand-in for #require so the probe stays dependency-free.
func requireValue<T>(_ value: T?) throws -> T {
    guard let value else { throw BrambleProbeFailure.unexpected("nil where a value was required") }
    return value
}

@main
struct Bramble {
    static func main() async {
        let arguments = CommandLine.arguments
        guard arguments.count == 2 else {
            print("Usage: check-bramble FIXTURES_DIR")
            exit(2)
        }
        do {
            try await run(fixtures: URL(fileURLWithPath: arguments[1]))
        } catch {
            print("Bramble probe failed: \(error)")
            exit(1)
        }
    }
}
