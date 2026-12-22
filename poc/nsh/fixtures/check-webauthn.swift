// From the repo root run swift poc/nsh/fixtures/check-webauthn.swift
// This standalone host has its own app identity. Repeat inside Surffish to
// check behavior under its signing identity and extension configuration.
import AppKit
import WebKit

@MainActor
func loadProbe() async throws -> WKWebExtensionContext {
    // Swift scripts can have a relative #filePath. WebKit aborts when
    // given a resource URL relative to a separate base URL.
    let folder = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
        .appendingPathComponent("webauthn-probe", isDirectory: true)
        .absoluteURL
    let ext = try await WKWebExtension(resourceBaseURL: folder)
    let context = WKWebExtensionContext(for: ext)
    for pattern in ext.requestedPermissionMatchPatterns {
        context.setPermissionStatus(.grantedExplicitly, for: pattern)
    }
    return context
}

@MainActor
final class Probe: NSObject, NSApplicationDelegate, WKNavigationDelegate {
    let window = NSWindow(
        contentRect: NSRect(x: 0, y: 0, width: 780, height: 760),
        styleMask: [.titled, .closable, .resizable, .miniaturizable],
        backing: .buffered, defer: false)
    let controller = WKWebExtensionController(configuration: .nonPersistent())

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    func applicationDidFinishLaunching(_ notification: Notification) {
        Task {
            do {
                let context = try await loadProbe()
                try controller.load(context)
                // WebKit rejects extension URLs in a generic WKWebView,
                // even one with the same webExtensionController.
                guard let url = context.optionsPageURL,
                      let config = context.webViewConfiguration else {
                    throw CocoaError(.fileReadCorruptFile)
                }
                let view = WKWebView(frame: window.contentView!.bounds, configuration: config)
                view.navigationDelegate = self
                window.title = "WebAuthn probe · Standalone WebKit"
                window.contentView = view
                window.center()
                window.makeKeyAndOrderFront(nil)
                NSApp.activate(ignoringOtherApps: true)
                window.makeFirstResponder(view)
                view.load(URLRequest(url: url))
            } catch {
                fail(error)
            }
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        webView.evaluateJavaScript("typeof document.getElementById('prf')?.onclick === 'function'") { value, error in
            guard value as? Bool == true else {
                self.fail(error ?? CocoaError(.fileReadCorruptFile))
                return
            }
            print("WebAuthn probe ready. Choose Register with PRF.")
            if CommandLine.arguments.contains("--check") { NSApp.terminate(nil) }
        }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!,
                 withError error: Error) { fail(error) }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
                 withError error: Error) { fail(error) }

    func fail(_ error: Error) {
        print("Unable to load the test extension.", error)
        exit(1)
    }
}

// --manifest-only skips navigation. --check loads the UI without requesting a passkey.
if CommandLine.arguments.contains("--manifest-only") {
    Task { @MainActor in
        do {
            let context = try await loadProbe()
            guard context.optionsPageURL?.lastPathComponent == "options.html" else {
                throw CocoaError(.fileReadCorruptFile)
            }
            print("WebKit loaded the probe and resolved options.html")
            exit(0)
        } catch {
            print("Unable to load the test extension.", error)
            exit(1)
        }
    }
    RunLoop.main.run()
}

if CommandLine.arguments.contains("--check") {
    DispatchQueue.global().asyncAfter(deadline: .now() + 20) {
        print("Timed out waiting for the WebKit options page. Run --check in a macOS desktop session.")
        exit(1)
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.regular)
MainActor.assumeIsolated {
    let probe = Probe()
    app.delegate = probe
    withExtendedLifetime(probe) {
        app.run()
    }
}
