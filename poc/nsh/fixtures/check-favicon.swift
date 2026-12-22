// Run with `swift fixtures/check-favicon.swift` on macOS. Uses WebKit's real
// decoder and isolated content world; the test does not need a favicon service.
import AppKit
import WebKit

final class Check: NSObject, WKNavigationDelegate {
    let web = WKWebView()
    let script: String
    var checkingMissingIcon = false

    override init() {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
        script = try! String(contentsOf: root.appendingPathComponent(
            "../ext/surffish-nsh-native/src/favicon.js"), encoding: .utf8)
            + "\nreturn await readFavicon();"
        super.init()
        web.navigationDelegate = self
    }

    func load(_ links: String) {
        // Port zero has no HTTP listener: /favicon.ico cannot supply the
        // missing result or accidentally hide a decoder failure.
        web.loadHTMLString("<html><head>\(links)</head><body>test</body></html>",
                           baseURL: URL(string: "http://127.0.0.1:0/")!)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        web.callAsyncJavaScript(script, arguments: [:], in: nil, in: .defaultClient) { result in
            guard case let .success(value) = result, let uri = value as? String else {
                fatalError("JavaScript failed: \(result)")
            }
            if self.checkingMissingIcon {
                precondition(uri.isEmpty, "A missing image must leave the monogram")
                print("WebKit: invalid candidate skipped, SVG rasterized to 32×32 PNG, missing icon cleared")
                exit(0)
            }
            let prefix = "data:image/png;base64,"
            guard uri.hasPrefix(prefix), let data = Data(base64Encoded: String(uri.dropFirst(prefix.count))),
                  let image = NSBitmapImageRep(data: data), image.pixelsWide == 32, image.pixelsHigh == 32,
                  let pixel = image.colorAt(x: 16, y: 16), pixel.redComponent > 0.9, pixel.alphaComponent > 0.9
            else { fatalError("Expected rendered red SVG pixels in a small PNG") }
            self.checkingMissingIcon = true
            self.load("")
        }
    }
}

let app = NSApplication.shared
let check = Check()
let svg = Data("<svg xmlns='http://www.w3.org/2000/svg' width='16' height='16'><rect width='16' height='16' fill='red'/></svg>".utf8)
check.load("<link rel='icon' href='data:image/png;base64,AA=='><link rel='icon' href='data:image/svg+xml;base64,\(svg.base64EncodedString())'>")
DispatchQueue.main.asyncAfter(deadline: .now() + 15) { fatalError("WebKit did not finish") }
app.run()
