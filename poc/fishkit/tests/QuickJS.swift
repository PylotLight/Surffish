import Foundation

enum QuickJSFailure: Error { case missing(String), unexpected(String) }

func checked(_ error: UnsafeMutablePointer<CChar>?) -> String? {
    guard let error else { return nil }
    defer { fish_js_free(error) }
    return String(cString: error)
}

func call(_ runtime: OpaquePointer?, _ name: String, _ json: String? = nil,
          _ what: String) throws -> String {
    var error: UnsafeMutablePointer<CChar>?
    let value = json.map { fish_js_call(runtime, name, $0, &error) } ?? fish_js_call(runtime, name, nil, &error)
    guard let value else { throw QuickJSFailure.missing(checked(error) ?? what) }
    defer { fish_js_free(value) }
    return String(cString: value)
}

func run(_ runtime: OpaquePointer?, _ path: String, _ what: String) throws {
    let source = try String(contentsOfFile: path, encoding: .utf8)
    var error: UnsafeMutablePointer<CChar>?
    if fish_js_run(runtime, source, &error) != 0 {
        throw QuickJSFailure.missing(checked(error) ?? what)
    }
}

func object(_ json: String, _ what: String) throws -> [String: Any] {
    guard let data = json.data(using: .utf8),
          let value = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
        throw QuickJSFailure.unexpected(what)
    }
    return value
}

func labelsAndActions(_ node: [String: Any]) -> (labels: [String], actions: [String], texts: [String]) {
    var labels: [String] = []
    var actions: [String] = []
    var texts: [String] = []
    func walk(_ value: Any) {
        guard let map = value as? [String: Any] else { return }
        let props = map["props"] as? [String: Any] ?? [:]
        // Only button nodes carry the visible label; sections use `label`
        // as their accessible name.
        if map["type"] as? String == "button" {
            if let label = props["label"] as? String { labels.append(label) }
            if let action = props["action"] as? String { actions.append(action) }
        }
        if let text = props["value"] as? String { texts.append(text) }
        for child in map["children"] as? [[String: Any]] ?? [] { walk(child) }
    }
    walk(node)
    return (labels, actions, texts)
}

final class Emitter: @unchecked Sendable {
    var events: [String] = []
}

@main
struct QuickJSProbe {
    static func main() {
        setbuf(stdout, nil)
        let emit: FishJSEmit = { text, context in
            guard let text, let context else { return }
            Unmanaged<Emitter>.fromOpaque(context).takeUnretainedValue().events.append(String(cString: text))
        }
        let emitter = Emitter()
        let context = Unmanaged.passRetained(emitter).toOpaque()
        var createError: UnsafeMutablePointer<CChar>?
        guard let runtime = fish_js_create(emit, context, &createError) else {
            fatalError(checked(createError) ?? "runtime creation failed")
        }
        print("QuickJS \(String(cString: fish_js_version()))")
        precondition(String(cString: fish_js_version()).hasPrefix("quickjs-2025-04-26-"),
                     "engine version pin drifted from VENDOR.json")

        let arguments = CommandLine.arguments
        guard arguments.count == 3 else {
            print("Usage: check-js COUNTER_JS TABNOTICE_JS")
            fish_js_destroy(runtime)
            exit(2)
        }

        do {
            try probe(runtime: runtime, emitter: emitter, arguments: arguments)
        } catch {
            print("QuickJS probe failed: \(error)")
            fish_js_destroy(runtime)
            Unmanaged<Emitter>.fromOpaque(context).release()
            exit(1)
        }

        fish_js_destroy(runtime)
        Unmanaged<Emitter>.fromOpaque(context).release()
        print("Passed QuickJS shutdown")
    }

    static func probe(runtime: OpaquePointer?, emitter: Emitter, arguments: [String]) throws {
        // J01: trusted TSX counter, keyed tabs, native actions and budget failure.
        try run(runtime, arguments[1], "counter script")
        var debugError: UnsafeMutablePointer<CChar>?
        if fish_js_run(runtime, "globalThis.Debug = function() { return \"ok\"; };", &debugError) != 0 {
            print("debug eval failed: \(checked(debugError) ?? "?")")
        }
        let initial = try object(call(runtime, "FishCounter.snapshot", nil, "initial counter"), "initial counter")
        precondition(initial["count"] as? Int == 0)
        precondition(initial["selected"] as? String == "tide")
        precondition(initial["tabs"] as? [String] == ["tide", "reef"])

        var count = 0
        var selected = "tide"
        for (json, expectedCount, expectedSelected) in [
            ("{\"type\":\"increment\"}", 1, "tide"),
            ("{\"type\":\"increment\"}", 2, "tide"),
            ("{\"type\":\"decrement\"}", 1, "tide"),
            ("{\"type\":\"select\",\"key\":\"reef\"}", 1, "reef"),
        ] {
            let before = emitter.events.count
            _ = try call(runtime, "FishCounter.dispatch", json, "counter dispatch")
            let snapshot = try object(call(runtime, "FishCounter.snapshot", nil, "counter snapshot"), "counter snapshot")
            precondition(snapshot["count"] as? Int == expectedCount)
            precondition(snapshot["selected"] as? String == expectedSelected)
            precondition(emitter.events.count == before + 1)
            let event = try object(emitter.events[before], "emitted action")
            precondition(event["type"] as? String == "action")
            count = expectedCount
            selected = expectedSelected
        }
        precondition(count == 1 && selected == "reef")

        var interrupted = false
        do { _ = try call(runtime, "FishCounter.burn", nil, "budget burn") }
        catch let QuickJSFailure.missing(message) {
            interrupted = message.lowercased().contains("interrupt") || message.lowercased().contains("budget")
        }
        precondition(interrupted, "the interrupt budget must fail a long job")
        let afterInterrupt = try object(call(runtime, "FishCounter.snapshot", nil, "snapshot after interrupt"), "counter after interrupt")
        precondition(afterInterrupt["count"] as? Int == 1 && afterInterrupt["selected"] as? String == "reef")
        _ = try call(runtime, "FishCounter.dispatch", "{\"type\":\"decrement\"}", "dispatch after interrupt")
        let recovered = try object(call(runtime, "FishCounter.snapshot", nil, "recovered snapshot"), "recovered counter")
        precondition(recovered["count"] as? Int == 0)
        print("Passed J01 counter identities, keyed tabs, native actions, budget failure and recovery")

        // J02: port the real NSH tab interstitial and compare with a pure host
        // implementation of the same rendered tree and actions.
        try run(runtime, arguments[2], "tab notice script")
        struct Expected { let labels: [String]; let actions: [String]; let busy: Bool }
        func pure(_ kind: String, canGoBack: Bool, reload: Bool) -> Expected {
            switch kind {
            case "crashed":
                return Expected(labels: ["Reload"], actions: ["reload"], busy: reload)
            case "unresponsive":
                return Expected(labels: ["Wait", "Kill page"], actions: ["wait", "kill"], busy: false)
            default:
                return Expected(labels: canGoBack ? ["Go back", "Continue to HTTP"] : ["Continue to HTTP"],
                                actions: canGoBack ? ["back", "continue-http"] : ["continue-http"],
                                busy: false)
            }
        }
        for (kind, canGoBack, action) in [
            ("crashed", false, "reload"),
            ("unresponsive", false, "kill"),
            ("https", false, "continue-http"),
            ("https", true, "back"),
        ] {
            var interstitial: [String: Any] = ["kind": kind]
            if kind == "crashed" { interstitial["label"] = "test"; interstitial["reason"] = "initial" }
            if kind == "https" {
                interstitial["host"] = "example.org"
                interstitial["source"] = "typed"
                interstitial["error"] = "tls"
            }
            let input = try JSONSerialization.data(withJSONObject: [
                "interstitial": interstitial, "canGoBack": canGoBack,
            ])
            let reset = try call(runtime, "FishTabNotice.reset", String(decoding: input, as: UTF8.self), "reset notice")
            let snapshot = try object(reset, "notice snapshot")
            guard let tree = snapshot["tree"] as? [String: Any] else { throw QuickJSFailure.unexpected("notice tree") }
            let before = labelsAndActions(tree)
            let expectedBefore = pure(kind, canGoBack: canGoBack, reload: false)
            precondition(before.labels == expectedBefore.labels && before.actions == expectedBefore.actions)
            precondition(snapshot["busy"] as? Bool == false)

            let emittedBefore = emitter.events.count
            let afterJSON = try call(runtime, "FishTabNotice.run", "\"\(action)\"", "run notice action")
            let after = try object(afterJSON, "notice after action")
            guard let afterTree = after["tree"] as? [String: Any] else { throw QuickJSFailure.unexpected("notice tree after action") }
            let afterParts = labelsAndActions(afterTree)
            let expectedAfter = pure(kind, canGoBack: canGoBack, reload: action == "reload")
            precondition(afterParts.labels == expectedBefore.labels && afterParts.actions == expectedBefore.actions)
            precondition(after["busy"] as? Bool == expectedAfter.busy)
            precondition(emitter.events.count == emittedBefore + 1)
            let event = try object(emitter.events[emittedBefore], "notice action event")
            precondition((event["type"] as? String) == "action")
            precondition(((event["name"] as? String) ?? "") == action)
        }
        print("Passed J02 NSH tab interstitial port, action bridge and pure-host comparison")

        let counterSize = (try? String(contentsOfFile: arguments[1], encoding: .utf8))?.utf8.count ?? 0
        let noticeSize = (try? String(contentsOfFile: arguments[2], encoding: .utf8))?.utf8.count ?? 0
        print("JS bundles: counter=\(counterSize)B tab-notice=\(noticeSize)B emitted=\(emitter.events.count)")

        // J02 cost report at probe level: the same state machine run through
        // the QuickJS bridge and through a hand-written Swift mirror that
        // builds the same snapshot string. Neither measures app UI.
        let cycles = 10_000
        let jsStart = Date().timeIntervalSinceReferenceDate
        for _ in 0..<cycles {
            _ = try call(runtime, "FishCounter.dispatch", "{\"type\":\"increment\"}", "cost dispatch")
            _ = try call(runtime, "FishCounter.snapshot", nil, "cost snapshot")
        }
        let jsElapsed = Date().timeIntervalSinceReferenceDate - jsStart
        var mirrorCount = 0
        var mirrorSelected = "tide"
        let mirrorStart = Date().timeIntervalSinceReferenceDate
        for _ in 0..<cycles {
            mirrorCount += 1
            if mirrorCount % 4 == 0 { mirrorSelected = "reef" }
            _ = "{\"count\":\(mirrorCount),\"selected\":\"\(mirrorSelected)\",\"tabs\":[\"tide\",\"reef\"]}"
        }
        let mirrorElapsed = Date().timeIntervalSinceReferenceDate - mirrorStart
        print(String(format: "JS interaction cost: %d cycles — QuickJS %.3f s (%.1f µs/cycle), Swift mirror %.3f s (%.1f µs/cycle)",
                     cycles, jsElapsed, jsElapsed / Double(cycles) * 1e6,
                     mirrorElapsed, mirrorElapsed / Double(cycles) * 1e6))
    }
}
