import AppKit
import WebKit

@MainActor
final class Lab: NSObject, NSApplicationDelegate, WKNavigationDelegate {
    private let window = NSWindow(
        contentRect: NSRect(x: 0, y: 0, width: 1100, height: 760),
        styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
        backing: .buffered, defer: false)
    private let root = NSView()
    private let backdrop = NSView()
    private let rail = NSStackView()
    private let address = NSTextField()
    private let materials = NSPopUpButton()
    private let status = NSTextField(labelWithString: "")
    private var width: NSLayoutConstraint!
    private var model = Model()
    private let container = NSView()
    private let store = WKWebsiteDataStore.nonPersistent()
    private let names = ["Lagoon", "Reef"]
    private var pages: [UInt32: WKWebView] = [:]
    private var loads: [UInt32: (navigation: WKNavigation, token: UInt32)] = [:]
    private var current: WKWebView? { pages[model.selected] }

    func applicationDidFinishLaunching(_ notification: Notification) {
        window.title = "FishKit Lab"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.isOpaque = false
        window.backgroundColor = .clear
        window.isReleasedWhenClosed = false
        window.minSize = NSSize(width: 800, height: 480)
        window.contentView = root
        window.appearance = NSAppearance(named: .darkAqua)
        fill(backdrop, in: root)
        installMenu()
        let bar = NSStackView()
        bar.spacing = 8
        bar.addArrangedSubview(button("sidebar.left", "Toggle sidebar", #selector(toggle)))
        bar.addArrangedSubview(button("chevron.left", "Back", #selector(back)))
        bar.addArrangedSubview(button("chevron.right", "Forward", #selector(forward)))
        bar.addArrangedSubview(button("stop.circle", "Stop loading", #selector(cancelLoad)))
        address.placeholderString = "Enter a URL"
        address.bezelStyle = .roundedBezel
        address.target = self
        address.action = #selector(navigate)
        address.heightAnchor.constraint(equalToConstant: 27).isActive = true
        address.setContentHuggingPriority(.defaultLow, for: .horizontal)
        address.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        bar.addArrangedSubview(address)
        materials.addItems(withTitles: Material.allCases.map(\.rawValue))
        materials.target = self
        materials.action = #selector(updateMaterial)
        bar.addArrangedSubview(materials)
        status.textColor = .secondaryLabelColor
        status.font = .systemFont(ofSize: 11)
        bar.addArrangedSubview(status)
        rail.orientation = .vertical
        rail.alignment = .leading
        rail.spacing = 8
        for i in 0..<2 {
            let tab = NSButton(title: "", target: self, action: #selector(selectTab(_:)))
            tab.tag = i
            tab.bezelStyle = .inline
            rail.addArrangedSubview(tab)
        }
        rail.addArrangedSubview(button("plus", "Open tab (two maximum)", #selector(openTab)))
        rail.addArrangedSubview(button("xmark", "Close selected tab", #selector(closeTab)))
        container.wantsLayer = true
        container.layer?.cornerRadius = 12
        container.layer?.masksToBounds = true
        for view in [bar, rail, container] {
            view.translatesAutoresizingMaskIntoConstraints = false
            root.addSubview(view)
        }
        width = rail.widthAnchor.constraint(equalToConstant: 160)
        NSLayoutConstraint.activate([
            width, bar.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 86),
            bar.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -14),
            bar.topAnchor.constraint(equalTo: root.topAnchor),
            bar.heightAnchor.constraint(equalToConstant: 37),
            rail.topAnchor.constraint(equalTo: bar.bottomAnchor, constant: 10),
            rail.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 10),
            container.leadingAnchor.constraint(equalTo: rail.trailingAnchor, constant: 8),
            container.topAnchor.constraint(equalTo: bar.bottomAnchor),
            container.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -8),
            container.bottomAnchor.constraint(equalTo: root.bottomAnchor, constant: -8)
        ])
        openTab()
        openTab()
        _ = model.send(.select, id: model.slots[0].id)
        NSWorkspace.shared.notificationCenter.addObserver(self, selector: #selector(updateMaterial),
            name: NSWorkspace.accessibilityDisplayOptionsDidChangeNotification, object: nil)
        updateMaterial()
        render()
        window.center()
        window.makeKeyAndOrderFront(nil)
        NSApp.activate()
    }

    private func fill(_ child: NSView, in parent: NSView) {
        child.frame = parent.bounds
        child.autoresizingMask = [.width, .height]
        parent.addSubview(child)
    }

    private func button(_ symbol: String, _ label: String, _ selector: Selector) -> NSButton {
        let button = NSButton(image: NSImage(systemSymbolName: symbol, accessibilityDescription: label)!,
                              target: self, action: selector)
        button.isBordered = false
        button.toolTip = label
        return button
    }

    private func installMenu() {
        let menu = NSMenu()
        for (title, items) in [
            ("FishKit Lab", [("Quit FishKit Lab", "terminate:", "q")]),
            ("Edit", [("Cut", "cut:", "x"), ("Copy", "copy:", "c"),
                      ("Paste", "paste:", "v"), ("Select All", "selectAll:", "a")])
        ] {
            let submenu = NSMenu(title: title)
            menu.addItem(withTitle: title, action: nil, keyEquivalent: "").submenu = submenu
            for (label, action, key) in items {
                submenu.addItem(withTitle: label, action: NSSelectorFromString(action), keyEquivalent: key)
            }
        }
        NSApp.mainMenu = menu
    }

    @objc private func updateMaterial() {
        let supported: Bool
        if #available(macOS 26, *) { supported = true } else { supported = false }
        let mode = Material.allCases[materials.indexOfSelectedItem].resolved(
            hasGlass: supported, reduceTransparency: NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency)
        backdrop.subviews.forEach { $0.removeFromSuperview() }
        status.stringValue = mode.rawValue
        if mode == .glass, #available(macOS 26, *) {
            let glass = NSGlassEffectView()
            glass.cornerRadius = 16
            fill(glass, in: backdrop)
        } else if mode == .sidebar {
            let blur = NSVisualEffectView()
            blur.blendingMode = .behindWindow
            blur.material = .sidebar
            fill(blur, in: backdrop)
        } else {
            let solid = NSView()
            solid.wantsLayer = true
            solid.layer?.backgroundColor = NSColor(white: 0.13, alpha: 1).cgColor
            fill(solid, in: backdrop)
        }
    }

    @objc private func openTab() {
        guard model.send(.open) == .create else { return }
        let id = model.selected
        let name = names[model.slots.firstIndex { $0.id == id }!]
        let config = WKWebViewConfiguration()
        config.websiteDataStore = store
        let page = WKWebView(frame: .zero, configuration: config)
        page.navigationDelegate = self
        pages[id] = page
        fill(page, in: container)
        page.loadHTMLString("""
            <style>body{color:#efffff;background:\(name == "Lagoon" ? "#123b42" : "#352c49");
            font:18px system-ui;padding:12%;height:140vh}h1{font-size:3em}input{font:inherit}</style>
            <small>FISHKIT LAB / WEBKIT</small><h1>\(name)</h1>
            <p>Switch tabs to check selection, focus and scroll position.</p>
            <input placeholder="Type a test value">
            """, baseURL: nil)
        render()
    }

    @objc private func closeTab() {
        let id = model.selected
        guard model.send(.close, id: id) == .destroy else { return }
        loads[id] = nil
        let page = pages.removeValue(forKey: id)
        page?.navigationDelegate = nil
        page?.stopLoading()
        page?.removeFromSuperview()
        render()
        window.makeFirstResponder(current)
    }

    @objc private func cancelLoad() {
        let id = model.selected
        guard let load = loads[id],
              model.send(.cancel, id: id, request: load.token) == .stop else { return }
        loads[id] = nil
        current?.stopLoading()
        render()
    }

    private func render() {
        width.constant = model.expanded ? 160 : 32
        for (i, slot) in model.slots.enumerated() {
            pages[slot.id]?.isHidden = slot.id != model.selected
            let tab = rail.arrangedSubviews[i] as! NSButton
            tab.isHidden = slot.id == 0
            tab.title = model.expanded ? "\(i + 1)   \(names[i])" : "\(i + 1)"
            tab.state = slot.id == model.selected ? .on : .off
        }
        (rail.arrangedSubviews[2] as! NSButton).isEnabled = pages.count < 2
        (rail.arrangedSubviews[3] as! NSButton).isEnabled = current != nil
        address.isEnabled = current != nil
        address.stringValue = current?.url?.absoluteString ?? ""
    }

    @objc private func toggle() { _ = model.send(.toggleRail); render() }
    @objc private func selectTab(_ sender: NSButton) {
        let id = model.slots[sender.tag].id
        guard model.send(.select, id: id) == .render else { return }
        render()
        window.makeFirstResponder(current)
    }
    @objc private func back() { current?.goBack() }
    @objc private func forward() { current?.goForward() }
    @objc private func navigate() {
        let text = address.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let url = URL(string: text.contains("://") ? text : "https://" + text),
              url.host != nil, ["https", "http"].contains(url.scheme?.lowercased() ?? "") else {
            render()
            return
        }
        current?.load(URLRequest(url: url))
    }
    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        guard let navigation, let id = pages.first(where: { $0.value === webView })?.key,
              model.send(.begin, id: id) == .track else { return }
        loads[id] = (navigation, model.pending(id))
    }

    private func finish(_ page: WKWebView, _ navigation: WKNavigation?) {
        guard let navigation, let id = pages.first(where: { $0.value === page })?.key,
              let load = loads[id], load.navigation === navigation,
              model.send(.complete, id: id, request: load.token) == .commit else { return }
        loads[id] = nil
        if page === current && address.currentEditor() == nil {
            address.stringValue = page.url?.absoluteString ?? ""
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        finish(webView, navigation)
    }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        finish(webView, navigation)
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        finish(webView, navigation)
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        guard let id = pages.first(where: { $0.value === webView })?.key else { return }
        finish(webView, loads[id]?.navigation)
    }
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
        let scheme = action.request.url?.scheme?.lowercased() ?? ""
        decisionHandler(["about", "http", "https"].contains(scheme) ? .allow : .cancel)
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
}

withRuntime {
    let app = NSApplication.shared
    let delegate = Lab()
    app.setActivationPolicy(.regular)
    app.delegate = delegate
    withExtendedLifetime(delegate) { app.run() }
}
