import AppKit
import WebKit

@MainActor
final class Lab: NSObject, NSApplicationDelegate, NSWindowDelegate, NSTextFieldDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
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
    private let leftTools = NSStackView()
    private let rightTools = NSStackView()
    private let railHost = HoverRail()
    private let grip = RailGrip()
    private let band = DragBand()
    private let shelf = NSStackView()
    private let diagnostics = NSTextField(wrappingLabelWithString: "")
    private let errorLabel = NSTextField(wrappingLabelWithString: "")
    private let errorPanel = NSStackView()
    private var errors: [UInt32: String] = [:]
    private var retries: [UInt32: URL] = [:]
    private var observations: [UInt32: [NSKeyValueObservation]] = [:]
    private var icons: [UInt32: NSImage] = [:]
    private var iconRequests = DocumentRequests()
    private var rows: [TabRow] = []
    private lazy var plus = button("plus", "Open tab", #selector(openTab))
    private lazy var close = button("xmark", "Close selected tab", #selector(closeTab))
    private lazy var previous = button("chevron.left", "Back", #selector(back))
    private lazy var next = button("chevron.right", "Forward", #selector(forward))
    private lazy var reloadButton = button("arrow.clockwise", "Reload", #selector(reload))
    private lazy var stop = button("stop.circle", "Stop loading", #selector(cancelLoad))
    private var shelfOpen = false
    private var hovering = false
    private var editing = false
    private var preferredRail: CGFloat = 190
    private var layoutRevision = 0
    private var hoverExit: Task<Void, Never>?
    private var model = Model()
    private let container = NSView()
    private var profile = Profile.ephemeral
    private var store = WKWebsiteDataStore.nonPersistent()
    private let rules = FishRuleManager()
    // F16: what the compiled shield list contains, for the diagnostics
    // shelf; set when the combined compile starts.
    private var rulesSource = ""
    private let shieldSettings = FishShieldSettings(defaults: .standard)
    private var shieldEnabled = FishShieldSettings(defaults: .standard).enabled
    private var shieldExceptions: [UInt64] = FishShieldSettings(defaults: .standard).exceptions
        .compactMap { $0.uint64Value == 0 ? nil : $0.uint64Value }
    private lazy var shieldButton = button("shield", "Toggle native shield", #selector(toggleShield))
    private let exceptionButton = NSButton(title: "Protect this site", target: nil, action: nil)
    private let ruleLabel = NSTextField(wrappingLabelWithString: "")
    // F12: the extension registry, its toolbar action and the diagnostics
    // shelf controls. The registry owns every WebKit extension object.
    private let extensions = ExtensionHost()
    // F16: Bramble's app-managed unlock. The key store answers the popup's
    // touchid channel (NSH's bramble_touch_id.m port — window/BrambleKeys,
    // shared with FishWindow since F19), and the process-local session slot
    // holds the master password the unlock body seals from the first trusted
    // submit — NSH's bramble_unlock.rs Slot.
    private let brambleKeys = FishBrambleKeys()
    private var brambleSecret: String?
    private var brambleNote = "off"
    // F18: playback and fullscreen mirrors for the diagnostics shelf.
    // Playback state is request-based (no KVO), so the host polls with
    // NSH's policy; fullscreen is derived from each page's KVO-backed
    // fullscreenState. The rail's per-tab audio indicator stays a
    // model-dependent deferral — the 20-word ABI carries no audio bit.
    private var audioPlaying = Set<UInt32>()
    private var playbackTick = 0

    private var fullscreenPageIDs: Set<UInt32> {
        Set(pages.compactMap { id, page in
            let state = page.fullscreenState
            return (state == .enteringFullscreen || state == .inFullscreen) ? id : nil
        })
    }
    private var extensionBadge = ""
    private var extensionLabel = ""
    private lazy var extensionButton = button("puzzlepiece", "Extension action", #selector(extensionAction))
    private let extensionOptions = NSButton(title: "Extension options", target: nil, action: nil)
    private var extensionPopover: NSPopover?
    // F13: find-in-page bar over the current page and the page-zoom controls.
    private let findBar = NSStackView()
    private let findField = NSTextField()
    private let findCount = NSTextField(labelWithString: "")
    private var findOpen = false
    private var findQuery = ""
    private var findBackwards = false
    private lazy var findButton = button("magnifyingglass", "Find in page", #selector(toggleFind))
    private let zoomOut = NSButton(title: "Zoom −", target: nil, action: nil)
    private let zoomIn = NSButton(title: "Zoom +", target: nil, action: nil)
    private let zoomLabel = NSTextField(labelWithString: "")
    // F13: the download ledger mirrors every WKDownload the pages start;
    // slots map a live download to its ledger index until it settles.
    private var downloads = DownloadLedger()
    private var downloadSlots: [ObjectIdentifier: Int] = [:]
    // F15: certificate challenges and media-capture permissions record into
    // the diagnostics shelf; both host families mirror the counts.
    private var challengeCount = 0
    private var challengeLabel = ""
    private var permissionCount = 0
    private var permissionLabel = ""
    private var geolocationCount = 0
    private var clearing = false
    private var closing = false
    private var switching = false
    private let names = ["Lagoon", "Reef"]
    private let fixtureColors = ["257179", "9e4271", "54683a", "7d5a3c", "4a5568", "6b4a63", "375a5f", "7a4f2e"]
    private var pages: [UInt32: WKWebView] = [:]
    private var loads = LoadRegistry<WKNavigation>()
    private var current: WKWebView? { pages[model.selected] }

    // Fixture names cover the first two slots; later tabs get numbered titles.
    private func tabTitle(_ slot: Int) -> String {
        slot < names.count ? names[slot] : "Tab \(slot + 1)"
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        // F17: the one-time NSH import runs before any settings read, so
        // the first launch already honours NSH's rail and shield layout.
        FishSettings.importNSH(into: .standard,
                               read: FishNSHStore.read,
                               hostID: FishHostID)
        window.title = "FishKit Lab"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.isOpaque = false
        window.backgroundColor = .clear
        window.isReleasedWhenClosed = false
        window.minSize = NSSize(width: 800, height: 480)
        window.contentView = root
        window.delegate = self
        fill(backdrop, in: root)
        installMenu()
        if let storedWidth = FishSettings.railWidth(.standard) {
            preferredRail = CGFloat(storedWidth)
        }
        // F10: a saved session carries the rail-pinned flag. Without one, keep
        // the legacy railPinned key so today's launch behaviour survives.
        let savedSession = Session.load(profile)
        if savedSession?.pinned
            ?? UserDefaults.standard.bool(forKey: FishSettings.railPinnedKey) { _ = model.send(.toggleRail) }
        leftTools.spacing = 7
        rightTools.spacing = 7
        leftTools.addArrangedSubview(button("sidebar.left", "Pin or unpin sidebar", #selector(toggle)))
        for item in [previous, next, reloadButton, stop] { leftTools.addArrangedSubview(item) }
        address.placeholderString = "Enter a URL"
        address.bezelStyle = .roundedBezel
        address.target = self
        address.action = #selector(navigate)
        address.delegate = self
        address.setAccessibilityLabel("Address")
        address.alignment = .center
        materials.addItems(withTitles: Material.allCases.map(\.rawValue))
        materials.target = self
        materials.action = #selector(updateMaterial)
        shieldButton.state = shieldEnabled ? .on : .off
        rightTools.addArrangedSubview(shieldButton)
        rightTools.addArrangedSubview(extensionButton)
        rightTools.addArrangedSubview(findButton)
        rightTools.addArrangedSubview(materials)
        rightTools.addArrangedSubview(button("sidebar.right", "Show lab diagnostics", #selector(toggleShelf)))
        status.textColor = .secondaryLabelColor
        status.font = .systemFont(ofSize: 11)
        shelf.orientation = .vertical
        shelf.alignment = .leading
        shelf.spacing = 14
        let heading = NSTextField(labelWithString: "FishKit Lab")
        heading.font = .systemFont(ofSize: 16, weight: .semibold)
        diagnostics.font = .monospacedSystemFont(ofSize: 11, weight: .regular)
        for item in [heading, status, diagnostics] { shelf.addArrangedSubview(item) }
        exceptionButton.target = self
        exceptionButton.action = #selector(toggleException)
        exceptionButton.setButtonType(.pushOnPushOff)
        ruleLabel.font = .systemFont(ofSize: 11)
        ruleLabel.textColor = .secondaryLabelColor
        shelf.addArrangedSubview(exceptionButton)
        shelf.addArrangedSubview(ruleLabel)
        let clear = NSButton(title: "Clear test site data", target: self, action: #selector(clearData))
        shelf.addArrangedSubview(clear)
        extensionOptions.target = self
        extensionOptions.action = #selector(openExtensionOptions)
        shelf.addArrangedSubview(extensionOptions)
        findBar.orientation = .horizontal
        findBar.spacing = 6
        findField.placeholderString = "Find in page"
        findField.target = self
        findField.action = #selector(runFindFromField)
        findField.setAccessibilityLabel("Find in page")
        findField.widthAnchor.constraint(equalToConstant: 190).isActive = true
        findCount.textColor = .secondaryLabelColor
        for item in [findField, findCount, button("chevron.up", "Previous match", #selector(findPrev)),
                     button("chevron.down", "Next match", #selector(findNext)),
                     button("xmark", "Close find", #selector(closeFind))] {
            findBar.addArrangedSubview(item)
        }
        findBar.isHidden = true
        zoomOut.target = self
        zoomOut.action = #selector(shrinkZoom)
        zoomIn.target = self
        zoomIn.action = #selector(growZoom)
        zoomLabel.font = .systemFont(ofSize: 11)
        zoomLabel.textColor = .secondaryLabelColor
        for item in [zoomOut, zoomLabel, zoomIn] { shelf.addArrangedSubview(item) }
        rail.orientation = .vertical
        rail.alignment = .leading
        rail.spacing = 8
        // F10: the rail mirrors the ordered model — one row per possible tab,
        // hidden beyond the count. Rows resolve their own slot index when
        // pressed, so selection, close and reorder always act on the tab a
        // row shows after any move.
        for _ in 0..<Model.capacity {
            let row = TabRow(tab: TabButton(title: "", target: self, action: #selector(selectTab(_:))))
            row.tab.bezelStyle = .inline
            row.tab.setButtonType(.pushOnPushOff)
            row.tab.alignment = .left
            row.tab.lineBreakMode = .byTruncatingTail
            row.tab.close = { [weak self, weak row] in
                guard let self, let row, let at = self.rows.firstIndex(where: { $0 === row }) else { return }
                self.closePage(self.model.slots[at].id)
            }
            row.moveEarlier = { [weak self, weak row] in
                guard let self, let row else { return }
                self.moveTab(at: row, by: -1)
            }
            row.moveLater = { [weak self, weak row] in
                guard let self, let row else { return }
                self.moveTab(at: row, by: 1)
            }
            rows.append(row)
            rail.addArrangedSubview(row)
            row.widthAnchor.constraint(equalTo: rail.widthAnchor).isActive = true
        }
        rail.addArrangedSubview(plus)
        rail.addArrangedSubview(close)
        railHost.addSubview(rail)
        railHost.addSubview(grip)
        railHost.changed = { [weak self] inside in self?.hover(inside) }
        grip.resize = { [weak self] width in
            guard let self else { return }
            self.preferredRail = min(350, max(164, width))
            UserDefaults.standard.set(Double(self.preferredRail), forKey: FishSettings.railWidthKey)
            self.layout()
        }
        container.wantsLayer = true
        container.layer?.cornerRadius = 12
        container.layer?.masksToBounds = true
        errorPanel.orientation = .vertical
        errorPanel.spacing = 14
        errorPanel.addArrangedSubview(errorLabel)
        errorPanel.addArrangedSubview(NSButton(title: "Retry", target: self, action: #selector(reload)))
        for view in [band, railHost, container, shelf, leftTools, rightTools, address, errorPanel, findBar] {
            root.addSubview(view)
        }
        layout()
        if let savedSession {
            restoreSession(savedSession)
        } else {
            openTab()
            openTab()
            _ = model.send(.select, id: model.slots[0].id)
        }
        NSWorkspace.shared.notificationCenter.addObserver(self, selector: #selector(updateMaterial),
            name: NSWorkspace.accessibilityDisplayOptionsDidChangeNotification, object: nil)
        updateMaterial()
        render()
        Task { @MainActor [weak self] in
            guard let self else { return }
            self.extensions.onActionUpdate = { [weak self] badge, label in
                guard let self else { return }
                self.extensionBadge = badge ?? ""
                self.extensionLabel = label ?? ""
                self.refresh()
            }
            self.extensions.onOpenTab = { [weak self] url in
                guard let self, let url else { return }
                self.openExtensionTab(url)
            }
            // F16: the touchid channel the real Bramble popup sends; the
            // fixture never sends it, so the wiring is harmless there.
            self.extensions.onTouchID = { [brambleKeys] message in
                // The reply crosses the continuation boundary boxed: the
                // ObjC block's Swift type is unannotated for isolation.
                final class Box: @unchecked Sendable { var value: [String: Any] = [:] }
                let box = await withCheckedContinuation {
                    (continuation: CheckedContinuation<Box, Never>) in
                    brambleKeys.handle(message) { reply in
                        let holder = Box()
                        holder.value = (reply as? [String: Any]) ?? [:]
                        continuation.resume(returning: holder)
                    }
                }
                return box.value
            }
            await self.loadExtensions()
            self.startPlaybackPolling()
        }
        Task { @MainActor [weak self] in
            guard let self else { return }
            // F16: fixture rules plus the bundled curated adblock list.
            let curated = FishCuratedAdblockJSON()
            self.rulesSource = curated != nil
                ? "curated \(FishCuratedAdblockVersion() ?? "v1")"
                : "fixture only"
            let installed = await self.rules
                .compileRulesJSON(FishCombinedShieldJSON(curated ?? ""))
            guard !self.closing else { return }
            if installed { self.applyShieldToPages() }
            self.refresh()
        }
        window.center()
        window.makeKeyAndOrderFront(nil)
        NSApp.activate()
        Perf.mark("first-frame")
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
        button.widthAnchor.constraint(equalToConstant: 23).isActive = true
        button.heightAnchor.constraint(equalToConstant: 27).isActive = true
        return button
    }

    private func layout(animated: Bool = false) {
        let size = root.bounds.size
        let expanded = model.expanded || hovering
        let frame = FrameMetrics(size: size, preferredRail: preferredRail, expanded: expanded,
                                 shelfOpen: shelfOpen, focused: editing)
        let top = size.height - FrameMetrics.toolbar
        layoutRevision += 1
        band.frame = CGRect(x: 0, y: top, width: size.width, height: 37)
        leftTools.frame = CGRect(x: 86, y: top + 5, width: 143, height: 27)
        rightTools.frame = CGRect(x: size.width - 199, y: top + 5, width: 185, height: 27)
        grip.isHidden = !expanded
        shelf.isHidden = !shelfOpen
        shelf.frame = CGRect(x: size.width - 202, y: top - 344, width: 186, height: 330)
        errorPanel.frame = CGRect(x: frame.page.midX - 160, y: frame.page.midY - 50, width: 320, height: 100)
        let targets: [(NSView, CGRect)] = [
            (address, CGRect(x: (size.width - frame.addressWidth) / 2, y: top + 5,
                             width: frame.addressWidth, height: FrameMetrics.addressHeight)),
            (container, frame.page),
            (railHost, CGRect(x: 0, y: 0, width: frame.railWidth, height: top)),
            // The ordered rail spans the full height below the toolbar so up
            // to eight tab rows plus the open/close buttons always fit.
            (rail, CGRect(x: 10, y: 8, width: frame.railWidth - 21, height: top - 16)),
            (grip, CGRect(x: frame.railWidth - 7, y: 0, width: 7, height: top)),
            (findBar, CGRect(x: size.width - 420, y: top - 40, width: 404, height: 32))
        ]
        let animate = animated && !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion && !window.inLiveResize
        NSAnimationContext.runAnimationGroup { context in
            context.duration = animate ? 0.38 : 0
            context.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
            for (view, rect) in targets {
                if animate { view.animator().frame = rect } else { view.frame = rect }
            }
        }
        updateDetails()
    }

    func windowDidResize(_ notification: Notification) { layout() }
    func controlTextDidBeginEditing(_ notification: Notification) { editing = true; layout(animated: true) }
    func controlTextDidEndEditing(_ notification: Notification) { editing = false; layout(animated: true) }
    func controlTextDidChange(_ notification: Notification) {
        // F10 omnibox completion: while the address field is edited, offer the
        // profile's history entries whose URL or host starts with the typed
        // prefix as an NSMenu below the field (History documents the bound).
        // Choosing one loads it; dismissing the menu leaves the field as typed.
        guard notification.object as? NSTextField === address, editing else { return }
        let matches = History.suggestions(address.stringValue, profile: profile)
        guard !matches.isEmpty else { return }
        let menu = NSMenu()
        for match in matches {
            let item = menu.addItem(withTitle: match, action: #selector(chooseSuggestion(_:)), keyEquivalent: "")
            item.target = self
            item.representedObject = match
        }
        menu.popUp(positioning: nil, at: NSPoint(x: 0, y: address.bounds.height + 4), in: address)
    }

    @objc private func chooseSuggestion(_ sender: NSMenuItem) {
        guard let match = sender.representedObject as? String else { return }
        address.stringValue = match
        navigate()
    }

    private func hover(_ inside: Bool) {
        hoverExit?.cancel()
        guard !model.expanded else { return }
        if inside {
            hovering = true
            render(animated: true)
        } else {
            hoverExit = Task { [weak self] in
                do { try await Task.sleep(for: .milliseconds(160)) } catch { return }
                self?.hovering = false
                self?.render(animated: true)
            }
        }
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
        let browser = NSMenu(title: "Browser")
        menu.addItem(withTitle: "Browser", action: nil, keyEquivalent: "").submenu = browser
        for (label, action, key) in [
            ("New Tab", #selector(openTab), "t"),
            ("Close Tab", #selector(closeTab), "w"),
            ("Open Location", #selector(focusAddress), "l"),
            ("Find in Page", #selector(toggleFind), "f"),
            ("Zoom In", #selector(growZoom), "+"),
            ("Zoom Out", #selector(shrinkZoom), "-"),
            ("Reload", #selector(reload), "r"),
            ("Back", #selector(back), "["),
            ("Forward", #selector(forward), "]"),
            ("Pin or Unpin Sidebar", #selector(toggle), "s"),
            ("Toggle Shield", #selector(toggleShield), ""),
            ("Protect or Allow Current Site", #selector(toggleException), ""),
            ("Toggle Diagnostics", #selector(toggleShelf), "d"),
            ("Switch Test Profile (closes tabs)", #selector(switchProfile), "")
        ] {
            browser.addItem(withTitle: label, action: action, keyEquivalent: key).target = self
        }
        NSApp.mainMenu = menu
    }

    @objc private func updateMaterial() {
        let supported: Bool
        if #available(macOS 26, *) { supported = true } else { supported = false }
        let mode = Material.allCases[materials.indexOfSelectedItem].resolved(
            hasGlass: supported, reduceTransparency: NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency)
        backdrop.subviews.forEach { $0.removeFromSuperview() }
        window.isOpaque = mode == .opaque
        window.backgroundColor = window.isOpaque ? .windowBackgroundColor : .clear
        status.stringValue = "Material: \(mode.rawValue)"
        if mode == .glass, #available(macOS 26, *) {
            let glass = NSGlassEffectView()
            glass.cornerRadius = 16
            fill(glass, in: backdrop)
        } else if mode == .sidebar {
            let blur = NSVisualEffectView()
            blur.blendingMode = .behindWindow
            blur.material = .sidebar
            fill(blur, in: backdrop)
        }
    }

    private func protectedHost(_ host: String?) -> Bool {
        guard shieldEnabled else { return false }
        guard let host, !host.isEmpty else { return true }
        return !shieldExceptions.contains(FishHostID(host))
    }

    private func applyShieldToPages() {
        for page in pages.values {
            rules.apply(to: page.configuration.userContentController, protected: protectedHost(page.url?.host))
        }
    }

    private func saveShield() {
        shieldSettings.enabled = shieldEnabled
        shieldSettings.exceptions = Array((shieldExceptions + [0, 0, 0, 0]).prefix(4))
            .map { NSNumber(value: $0) }
    }

    @objc private func toggleShield() {
        shieldEnabled.toggle()
        saveShield()
        applyShieldToPages()
        render()
    }

    @objc private func toggleException() {
        guard let host = current?.url?.host, !host.isEmpty else {
            address.selectText(nil)
            NSSound.beep()
            return
        }
        let id = FishHostID(host)
        if let index = shieldExceptions.firstIndex(of: id) { shieldExceptions.remove(at: index) }
        else if shieldExceptions.count < 4 { shieldExceptions.append(id) }
        else { shieldExceptions.removeLast(); shieldExceptions.append(id) }
        saveShield()
        applyShieldToPages()
        render()
    }

    @objc private func openTab() {
        guard let page = makePage(using: nil) else { return }
        loadFixture(page)
    }

    private func makePage(using supplied: WKWebViewConfiguration?) -> WKWebView? {
        guard !closing, !clearing, model.send(.open) == .create else { return nil }
        let id = model.selected
        let config = supplied ?? WKWebViewConfiguration()
        // A supplied configuration (the extension context's) keeps its own
        // data store; only a fresh page configuration adopts the profile's.
        if supplied == nil { config.websiteDataStore = store }
        if let controller = extensions.controller { config.webExtensionController = controller }
        rules.apply(to: config.userContentController, protected: protectedHost(nil))
        let page = WKWebView(frame: .zero, configuration: config)
        page.navigationDelegate = self
        page.uiDelegate = self
        let storedZoom = FishSettings.zoom(profile.rawValue, defaults: .standard)
        if storedZoom > 0 { page.pageZoom = CGFloat(storedZoom) }
        pages[id] = page
        if extensions.isLoaded { extensions.attach(id: id, view: page) }
        fill(page, in: container)
        observations[id] = [
            observe(page, \.title, id: id), observe(page, \.url, id: id),
            observe(page, \.canGoBack, id: id), observe(page, \.canGoForward, id: id),
            // F18: the web view's fullscreenState is the documented
            // observation point (the SDK carries no WKFullScreenDelegate).
            observe(page, \.fullscreenState, id: id)
        ]
        showSelection()
        persistSession()
        return page
    }

    private func observe<T>(_ page: WKWebView, _ key: KeyPath<WKWebView, T>, id: UInt32) -> NSKeyValueObservation {
        page.observe(key, options: [.new]) { [weak self] _, _ in
            Task { @MainActor in
                guard let self, self.pages[id] != nil else { return }
                self.refresh()
            }
        }
    }

    private func loadFixture(_ page: WKWebView) {
        guard let slot = model.slots.firstIndex(where: { pages[$0.id] === page }) else { return }
        let name = tabTitle(slot)
        guard let file = Bundle.main.url(forResource: "page", withExtension: "html"),
              let html = try? String(contentsOf: file, encoding: .utf8) else {
            errors[model.slots[slot].id] = "The bundled test page is missing."
            refresh()
            return
        }
        let source = html.replacingOccurrences(of: "{{name}}", with: name)
            .replacingOccurrences(of: "{{color}}", with: fixtureColors[slot % fixtureColors.count])
            .replacingOccurrences(of: "{{links}}", with: "<a href=\"#end\">Dive deeper ↓</a>")
        page.loadHTMLString(source, baseURL: nil)
    }

    @objc private func closeTab() { closePage(model.selected) }

    private func closePage(_ id: UInt32) {
        let wasSelected = model.selected == id
        guard loads.close(id, model: &model) else { return }
        iconRequests.invalidate(id)
        icons[id] = nil
        errors[id] = nil
        retries[id] = nil
        observations.removeValue(forKey: id)?.forEach { $0.invalidate() }
        audioPlaying.remove(id)
        extensions.detach(id)
        let page = pages.removeValue(forKey: id)
        page?.navigationDelegate = nil
        page?.uiDelegate = nil
        page?.stopLoading()
        page?.removeFromSuperview()
        guard !closing else { return }
        if wasSelected { showSelection() } else { render() }
        persistSession()
    }

    /// F18: NSH's playback poll — ask the selected tab, loading tabs, tabs
    /// already playing, and a full sweep every sixth tick so a background
    /// tab starting audio is noticed. Sleeping tabs have no mounted page;
    /// FishKit's eight-tab cap keeps the sweep cheap.
    private func startPlaybackPolling() {
        Task { @MainActor [weak self] in
            while !Task.isCancelled {
                guard let self, !self.closing else { return }
                try? await Task.sleep(for: .seconds(5))
                guard !self.closing else { return }
                self.playbackTick += 1
                let fullSweep = self.playbackTick % 6 == 0
                let downloading = self.downloads.running > 0
                for (id, page) in self.pages {
                    let needsPoll = fullSweep || id == self.model.selected ||
                        self.loads.contains(id) || self.audioPlaying.contains(id) ||
                        downloading
                    guard needsPoll else { continue }
                    page.requestMediaPlaybackState { [weak self] state in
                        Task { @MainActor in
                            guard let self, self.pages[id] != nil else { return }
                            let playing = state == .playing
                            let was = self.audioPlaying.contains(id)
                            guard playing != was else { return }
                            if playing { self.audioPlaying.insert(id) }
                            else { self.audioPlaying.remove(id) }
                            self.refresh()
                        }
                    }
                }
            }
        }
    }

    @objc private func switchProfile() {
        guard !clearing else { return }
        persistSession()
        switching = true
        for id in Array(pages.keys) { closePage(id) }
        switching = false
        profile = profile == .persistent ? .ephemeral : .persistent
        store = profile.identifier.map { WKWebsiteDataStore(forIdentifier: $0) } ?? .nonPersistent()
        extensions.unloadAll()
        shelfOpen = true
        // F10: switching restores the incoming profile's saved session; without
        // one, keep today's single fresh tab.
        if let saved = Session.load(profile) {
            restoreSession(saved)
        } else {
            openTab()
        }
        Task { @MainActor [weak self] in
            await self?.loadExtensions()
        }
    }

    // F10: session capture and replay. The record is the ordered URL list, the
    // selected slot and the rail flag; replay opens one tab per stored URL,
    // loads each committed URL (or the fixture for an empty entry) and then
    // selects the persisted index, clamped to the restored count.
    private func persistSession() {
        guard !closing, !clearing, !switching else { return }
        Session.save(SessionRecord(
            urls: model.slots.map { pages[$0.id]?.url?.absoluteString ?? "" },
            selected: model.index(of: model.selected) ?? 0,
            pinned: model.expanded), profile: profile)
    }

    private func restoreSession(_ record: SessionRecord) {
        for url in record.urls.prefix(Model.capacity) {
            guard let page = makePage(using: nil) else { break }
            let restored = url.isEmpty ? nil : Navigation.address(url)
            if let restored { page.load(URLRequest(url: restored)) } else { loadFixture(page) }
        }
        let index = min(max(0, record.selected), max(0, model.count - 1))
        if model.count > 0 { _ = model.send(.select, id: model.slots[index].id) }
        showSelection()
    }

    @objc private func clearData() {
        guard !clearing else { return }
        clearing = true
        for id in Array(pages.keys) { closePage(id) }
        render()
        store.removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast) { [weak self] in
            self?.clearing = false
            self?.openTab()
        }
    }

    // F12: load the bundled fixture with app-granted patterns and attach every
    // live page. Pages created before the load completes are reloaded here so
    // the content script sees the extension; the registry mints a fresh
    // identifier per load, so profile switches reload cleanly.
    // F13: WKWebExtension misbehaves when its resource URL sits inside the
    // running app bundle — the hosts trapped in-app while the same fixture
    // loaded headlessly from anywhere else. Stage the bundle copy outside
    // the main bundle and load that; the env override wins for probes.
    private func stagedFixture() -> URL? {
        let source: URL?
        if let override = ProcessInfo.processInfo.environment["FISHKIT_EXTENSION_DIR"],
           !override.isEmpty {
            source = URL(fileURLWithPath: override, isDirectory: true)
        } else {
            source = Bundle.main.resourceURL?.appendingPathComponent("test-ext")
        }
        guard let source,
              FileManager.default.fileExists(
                  atPath: source.appendingPathComponent("manifest.json").path) else { return nil }
        let staged = FileManager.default.temporaryDirectory
            .appendingPathComponent("fishkit-test-ext", isDirectory: true)
        try? FileManager.default.removeItem(at: staged)
        guard (try? FileManager.default.copyItem(at: source, to: staged)) != nil else { return source }
        return staged
    }

    private func loadExtensions() async {
        guard let fixture = stagedFixture() else {
            extensionLabel = "fixture missing"
            refresh()
            return
        }
        do {
            _ = try await extensions.load(baseURL: fixture, identifier: "fishkit-lab",
                                          grant: ["http://127.0.0.1/*", "http://localhost/*"],
                                          deny: [])
            extensionLabel = ""
            attachExtensionPages()
            if ProcessInfo.processInfo.environment["FISHKIT_PERF"] != nil {
                NSLog("FISHKIT_PERF ext-loaded=%d", extensions.isLoaded ? 1 : 0)
            }
        } catch {
            extensionLabel = "load failed"
        }
        refresh()
    }

    private func attachExtensionPages() {
        for (id, page) in pages.sorted(by: { $0.key < $1.key }) {
            extensions.attach(id: id, view: page)
            page.reload()
        }
        extensions.activate(model.selected)
    }

    private func openExtensionTab(_ url: URL) {
        // webkit-extension:// only commits in a view built over the context's
        // configuration; plain pages keep their own (FishWindow swaps views
        // instead, same rule).
        let configuration = url.scheme == "webkit-extension"
            ? extensions.context?.webViewConfiguration
            : nil
        guard let page = makePage(using: configuration) else { return }
        page.load(URLRequest(url: url))
    }

    @objc private func openExtensionOptions() {
        guard let url = extensions.optionsURL else { return }
        openExtensionTab(url)
    }

    // F13: find-in-page runs against the current page; the query survives tab
    // switches and re-runs there, matching NSH's per-page find behaviour.
    @objc private func toggleFind() {
        findOpen.toggle()
        findBar.isHidden = !findOpen
        if findOpen {
            findField.stringValue = findQuery
            window.makeFirstResponder(findField)
            runFindFromField()
        } else {
            window.makeFirstResponder(current)
        }
        render()
    }

    @objc private func runFindFromField() { runFind(backwards: findBackwards) }
    @objc private func findPrev() { runFind(backwards: true) }
    @objc private func findNext() { runFind(backwards: false) }

    @objc private func closeFind() {
        findOpen = false
        findBar.isHidden = true
        render()
    }

    private func runFind(backwards: Bool) {
        findQuery = findField.stringValue
        findBackwards = backwards
        guard let page = current, !findQuery.isEmpty else {
            findCount.stringValue = ""
            return
        }
        let configuration = WKFindConfiguration()
        configuration.backwards = backwards
        page.find(findQuery, configuration: configuration) { [weak self] result in
            guard let self else { return }
            // WKFindResult reports a hit, not a count; the label says so.
            self.findCount.stringValue = result.matchFound ? "match" : "no matches"
        }
    }

    @objc private func growZoom() { changeZoom(1.2) }
    @objc private func shrinkZoom() { changeZoom(1 / 1.2) }

    private func changeZoom(_ factor: Double) {
        guard let page = current else { return }
        let zoom = min(3, max(0.5, Double(page.pageZoom) * factor))
        page.pageZoom = CGFloat(zoom)
        UserDefaults.standard.set(zoom, forKey: FishSettings.zoomPrefix + profile.rawValue)
        refresh()
    }

    @objc private func extensionAction() {
        guard extensions.isLoaded else { return }
        let id = model.selected
        extensions.performAction(for: id)
        // The popup web view exists once WebKit answers the request.
        Task { @MainActor [weak self] in
            guard let self else { return }
            for _ in 0..<40 {
                if let popup = self.extensions.popupWebView(for: id) {
                    let popover = self.extensionPopover ?? NSPopover()
                    self.extensionPopover = popover
                    let controller = NSViewController()
                    controller.view = popup
                    popover.contentViewController = controller
                    popover.behavior = .transient
                    popover.show(relativeTo: self.extensionButton.bounds,
                                 of: self.extensionButton, preferredEdge: .maxY)
                    self.refresh()
                    self.unlockBramblePopup(popup)
                    return
                }
                try? await Task.sleep(for: .milliseconds(50))
            }
        }
    }

    /// F16: NSH's bramble_unlock flow over the real Bramble popup — the
    /// first run waits for the user's trusted submit and seals the master
    /// password into the session slot; later runs auto-fill it and submit.
    /// The quick-unlock touchid channel is answered separately by the key
    /// store wired at load time.
    private func unlockBramblePopup(_ popup: WKWebView) {
        Task { @MainActor [weak self] in
            guard let self,
                  self.extensions.context?.webExtension.displayName?
                      .lowercased().contains("bramble") == true
            else { return }
            // The body compares location.href against `expected`, so wait
            // for the popup document to commit before running it.
            for _ in 0..<100 {
                if popup.url != nil { break }
                try? await Task.sleep(for: .milliseconds(50))
            }
            guard let expected = popup.url?.absoluteString else { return }
            let outcome = await self.extensions.unlockBramble(
                in: popup, expected: expected, secret: self.brambleSecret ?? "")
            switch outcome {
            case let outcome where outcome.hasPrefix("enroll:"):
                self.brambleSecret = String(outcome.dropFirst("enroll:".count))
                self.brambleNote = "enrolled"
            case "unlocked":
                self.brambleNote = "unlocked"
            case "rejected":
                self.brambleNote = "rejected"
            default:
                if self.brambleNote == "off" { self.brambleNote = "gated" }
            }
            self.refresh()
        }
    }

    @objc private func cancelLoad() {
        let id = model.selected
        guard loads.cancel(id, model: &model) else { return }
        current?.stopLoading()
        render()
    }

    private func render(animated: Bool = false) {
        refresh()
        layout(animated: animated)
    }

    private func refresh() {
        let wide = model.expanded || hovering
        for (i, slot) in model.slots.enumerated() {
            let row = rows[i]
            row.isHidden = false
            row.setChevrons(shown: wide)
            row.earlier.isEnabled = i > 0
            row.later.isEnabled = i + 1 < model.count
            let page = pages[slot.id]
            page?.isHidden = slot.id != model.selected || errors[slot.id] != nil
            let title = page?.title.flatMap { $0.isEmpty ? nil : $0 } ?? tabTitle(i)
            let mark = slot.pending == 0 ? "\(i + 1)" : "…"
            row.tab.title = wide ? "\(mark)   \(title)" : mark
            row.tab.image = icons[slot.id]
            row.tab.imagePosition = row.tab.image == nil ? .noImage : (wide ? .imageLeading : .imageOnly)
            row.tab.toolTip = title
            row.tab.setAccessibilityLabel(title)
            row.tab.state = slot.id == model.selected ? .on : .off
        }
        for row in rows.dropFirst(model.count) { row.isHidden = true }
        plus.isEnabled = !clearing && model.count < Model.capacity
        close.isEnabled = current != nil
        previous.isEnabled = current?.canGoBack == true
        next.isEnabled = current?.canGoForward == true
        reloadButton.isEnabled = current != nil
        stop.isEnabled = loads.contains(model.selected)
        address.isEnabled = current != nil
        if !editing { address.stringValue = (retries[model.selected] ?? current?.url)?.absoluteString ?? "" }
        errorPanel.isHidden = errors[model.selected] == nil
        errorLabel.stringValue = errors[model.selected] ?? ""
        shieldButton.state = shieldEnabled ? .on : .off
        shieldButton.toolTip = shieldEnabled ? "Shield on" : "Shield off"
        shieldButton.setAccessibilityValue(shieldEnabled ? "On" : "Off")
        findBar.isHidden = !findOpen
        zoomLabel.stringValue = "\(Int(((current?.pageZoom ?? 1) * 100).rounded()))%"
        let host = current?.url?.host
        let identified = host?.isEmpty == false
        exceptionButton.isHidden = !identified || clearing
        let excepted = identified && shieldExceptions.contains(FishHostID(host!))
        exceptionButton.title = excepted ? "Allow this site" : "Protect this site"
        exceptionButton.state = excepted ? .on : .off
        ruleLabel.stringValue = rules.diagnostic ?? (rules.ruleList != nil
            ? "Native rules ready — \(rules.ruleCount) rules (\(rulesSource))"
            : "Compiling rules…")
        updateDetails()
    }

    private func updateDetails() {
        #if BLOOD
        let reducer = "Blood"
        #else
        let reducer = "Swift"
        #endif
        diagnostics.stringValue = """
        Core        \(reducer)
        Profile     \(profile.rawValue)
        Tabs        \(model.count)/\(Model.capacity)
        Pages       \(pages.count)
        Loading     \(loads.count)
        Observers   \(observations.values.reduce(0) { $0 + $1.count })
        Layout      \(layoutRevision)
        Shield      \(shieldEnabled ? "on" : "off")
        Rules       \(rules.ruleList != nil ? "ready · \(rules.ruleCount)" : (rules.diagnostic != nil ? "failed" : "compiling"))
        Exceptions  \(shieldExceptions.count)
        Downloads   \(downloads.total) · \(downloads.running) in flight · \(downloads.done) done · \(downloads.failed) failed
        Certificate \(challengeCount == 0 ? "none" : "\(challengeCount) · \(challengeLabel)")
        Permission  \(permissionCount == 0 ? "none" : "\(permissionCount) · \(permissionLabel)")
        Geolocation \(geolocationCount == 0 ? "none" : "\(geolocationCount) · granted")
        Audio       \(audioPlaying.count) playing\(fullscreenPageIDs.isEmpty ? "" : " · \(fullscreenPageIDs.count) fullscreen")
        Extension   \(extensions.isLoaded ? "loaded" : "off")\(extensionBadge.isEmpty ? "" : " badge=\(extensionBadge)")\(extensionLabel.isEmpty ? "" : " \(extensionLabel)")
        Bramble     \(brambleNote)\(brambleSecret == nil ? "" : " · session secret sealed")
        \(clearing ? "Clearing site data…" : "")
        """
    }

    @objc private func toggle() {
        _ = model.send(.toggleRail)
        UserDefaults.standard.set(model.expanded, forKey: FishSettings.railPinnedKey)
        persistSession()
        hovering = false
        render(animated: true)
    }
    @objc private func toggleShelf() { shelfOpen.toggle(); layout(animated: true) }
    @objc private func focusAddress() {
        if current == nil { openTab() }
        address.selectText(nil)
    }
    @objc private func reload() {
        guard let page = current else { return }
        errors[model.selected] = nil
        if let retry = retries.removeValue(forKey: model.selected) { page.load(URLRequest(url: retry)) }
        else if page.url == nil || page.url?.scheme == "about" { loadFixture(page) }
        else { page.reload() }
        refresh()
    }
    @objc private func selectTab(_ sender: NSButton) {
        guard let at = rows.firstIndex(where: { $0.tab === sender }) else { return }
        let id = model.slots[at].id
        guard model.send(.select, id: id) == .render else { return }
        persistSession()
        showSelection()
    }

    // F10: the chevrons move a tab one slot; the reducer ignores a move at an
    // edge or onto the same slot, and the buttons are disabled there anyway.
    private func moveTab(at row: TabRow, by offset: Int) {
        guard let from = rows.firstIndex(where: { $0 === row }) else { return }
        let to = from + offset
        guard to >= 0, to < model.count else { return }
        let id = model.slots[from].id
        guard model.send(.move, id: id, request: UInt32(to)) == .render else { return }
        persistSession()
        render()
    }

    private func showSelection() {
        // End any field editor session for the old tab, then unhide the new
        // page before requesting focus. Hidden views cannot take focus.
        window.makeFirstResponder(nil)
        editing = false
        render()
        if findOpen && !findQuery.isEmpty { runFindFromField() }
        if let page = current, !page.isHidden { window.makeFirstResponder(page) }
    }
    @objc private func back() { current?.goBack() }
    @objc private func forward() { current?.goForward() }
    @objc private func navigate() {
        guard let url = Navigation.address(address.stringValue) else {
            address.selectText(nil)
            NSSound.beep()
            return
        }
        window.makeFirstResponder(current)
        current?.load(URLRequest(url: url))
    }
    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        guard let navigation, let id = pages.first(where: { $0.value === webView })?.key,
              loads.start(navigation, id: id, model: &model) else { return }
        iconRequests.invalidate(id)
        icons[id] = nil
        errors[id] = nil
        retries[id] = nil
        refresh()
    }

    private func finish(_ page: WKWebView, _ navigation: WKNavigation?, error: Error? = nil) {
        guard let navigation, let id = pages.first(where: { $0.value === page })?.key else { return }
        let token = model.pending(id)
        guard loads.complete(navigation, id: id, model: &model) else { return }
        if let error, (error as? URLError)?.code != .cancelled {
            errors[id] = error.localizedDescription
            if let failed = (error as NSError).userInfo[NSURLErrorFailingURLErrorKey] as? URL,
               Navigation.permits(failed) { retries[id] = failed }
        } else if error == nil {
            Perf.firstUsable()
            if let url = page.url, url.scheme == "http" || url.scheme == "https" {
                History.record(url, profile: profile)
            }
            persistSession()
            iconRequests.begin(id, token: token)
            SiteIcon.read(page) { [weak self] image in
                guard let self, self.iconRequests.accept(id, token: token) else { return }
                self.icons[id] = image
                self.refresh()
            }
        }
        refresh()
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        finish(webView, navigation)
    }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        finish(webView, navigation, error: error)
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        finish(webView, navigation, error: error)
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        guard let id = pages.first(where: { $0.value === webView })?.key else { return }
        _ = loads.cancel(id, model: &model)
        iconRequests.invalidate(id)
        errors[id] = "This page stopped responding. Reload to recover."
        refresh()
    }
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
        let allowed = Navigation.permits(action.request.url)
        if allowed {
            rules.apply(to: webView.configuration.userContentController,
                        protected: protectedHost(action.request.url?.host))
        }
        decisionHandler(allowed ? .allow : .cancel)
    }
    // F13: attachment responses become downloads instead of committed pages;
    // the ledger mirrors each WKDownload until it settles.
    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler: @escaping @MainActor (WKNavigationResponsePolicy) -> Void) {
        let disposition = (response.response as? HTTPURLResponse)?
            .value(forHTTPHeaderField: "Content-Disposition") ?? ""
        decisionHandler(disposition.lowercased().contains("attachment") ? .download : .allow)
    }
    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction,
                 didBecome download: WKDownload) {
        download.delegate = self
    }
    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse,
                 didBecome download: WKDownload) {
        download.delegate = self
    }
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse,
                  suggestedFilename: String, completionHandler: @escaping @MainActor (URL?) -> Void) {
        let index = downloads.begin(suggestedFilename: suggestedFilename)
        downloadSlots[ObjectIdentifier(download)] = index
        let folder = FileManager.default.temporaryDirectory
            .appendingPathComponent("fishkit-downloads", isDirectory: true)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let destination = folder.appendingPathComponent((suggestedFilename as NSString).lastPathComponent)
        try? FileManager.default.removeItem(at: destination)
        completionHandler(destination)
        refresh()
    }
    func downloadDidFinish(_ download: WKDownload) {
        guard let index = downloadSlots.removeValue(forKey: ObjectIdentifier(download)) else { return }
        downloads.finish(index)
        refresh()
    }
    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        guard let index = downloadSlots.removeValue(forKey: ObjectIdentifier(download)) else { return }
        downloads.fail(index)
        refresh()
    }
    // F15: W03's certificate case and the §12 permission prompt. The challenge
    // is answered with the fixture's Basic credential; the capture prompt is
    // granted and both record into the diagnostics shelf.
    func webView(_ webView: WKWebView, didReceive challenge: URLAuthenticationChallenge,
                 completionHandler: @escaping @MainActor (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        challengeCount += 1
        challengeLabel = challenge.protectionSpace.authenticationMethod ==
            NSURLAuthenticationMethodHTTPBasic
            ? "Basic \(challenge.protectionSpace.realm ?? "realm")"
            : challenge.protectionSpace.authenticationMethod
        completionHandler(.useCredential,
                          URLCredential(user: "fishkit", password: "net", persistence: .none))
        refresh()
    }
    func webView(_ webView: WKWebView,
                 requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping @MainActor (WKPermissionDecision) -> Void) {
        permissionCount += 1
        permissionLabel = "\(type == .camera ? "camera" : "microphone") · \(origin.host)"
        decisionHandler(.grant)
        refresh()
    }
    // F20: geolocation permission — the macOS 27 delegate surface. NSH has
    // no precedent here, so FishKit grants and counts like the media prompt.
    func webView(_ webView: WKWebView,
                 requestGeolocationPermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo,
                 decisionHandler: @escaping @MainActor (WKPermissionDecision) -> Void) {
        geolocationCount += 1
        decisionHandler(.grant)
        refresh()
    }
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        guard webView === current, configuration.websiteDataStore === store,
              Navigation.popup(remaining: Model.capacity - pages.count, userLink: action.navigationType == .linkActivated,
                               url: action.request.url) else { return nil }
        return makePage(using: configuration)
    }
    func webViewDidClose(_ webView: WKWebView) {
        if let id = pages.first(where: { $0.value === webView })?.key { closePage(id) }
    }
    func windowWillClose(_ notification: Notification) {
        // F10: capture tabs, order and URLs before teardown retires them.
        persistSession()
        closing = true
        hoverExit?.cancel()
        NSWorkspace.shared.notificationCenter.removeObserver(self)
        for id in Array(pages.keys) { closePage(id) }
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
}

withRuntime {
    Perf.mark("start")
    let app = NSApplication.shared
    let delegate = Lab()
    app.setActivationPolicy(.regular)
    app.delegate = delegate
    withExtendedLifetime(delegate) { app.run() }
}
