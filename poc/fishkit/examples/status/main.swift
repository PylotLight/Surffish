import AppKit

// F7: menu-bar-only utility. It reuses the browser policy types and the same
// persisted settings keys, but owns no WebKit page, JS engine, window or
// background polling.
@main
@MainActor
final class StatusApp: NSObject, NSApplicationDelegate {
    private var statusItem: NSStatusItem?
    private let popover = NSPopover()
    private let defaults = UserDefaults.standard

    private var launches: Int {
        get { defaults.integer(forKey: "fishkit.status.launches") }
        set { defaults.set(max(0, newValue), forKey: "fishkit.status.launches") }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        launches += 1
        NSApp.setActivationPolicy(.accessory)
        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        item.button?.image = NSImage(systemSymbolName: "fish", accessibilityDescription: "FishKit Status")
        item.button?.setAccessibilityLabel("FishKit Status")
        item.button?.target = self
        item.button?.action = #selector(toggle)
        statusItem = item

        popover.behavior = .transient
        popover.animates = !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
        popover.contentViewController = content()
    }

    func applicationWillTerminate(_ notification: Notification) {
        if let statusItem { NSStatusBar.system.removeStatusItem(statusItem) }
        self.statusItem = nil
        popover.contentViewController = nil
    }

    @objc private func toggle() {
        guard let button = statusItem?.button else { return }
        if popover.isShown {
            popover.close()
        } else {
            popover.contentViewController = content()
            popover.show(relativeTo: button.bounds, of: button, preferredEdge: .minY)
        }
    }

    private func materialName() -> String {
        var hasGlass = false
        if #available(macOS 26, *) { hasGlass = true }
        let mode = Material.automatic.resolved(
            hasGlass: hasGlass,
            reduceTransparency: NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency)
        return mode.rawValue
    }

    private func settingsText() -> String {
        // F17: the shared readouts resolve through the versioned store.
        let shield = FishSettings.shieldEnabled(defaults)
        let saved = defaults.array(forKey: FishSettings.shieldExceptionsKey) as? [NSNumber] ?? []
        let exceptions = saved.filter { $0.uint64Value != 0 }.count
        let pinned = defaults.bool(forKey: FishSettings.railPinnedKey)
        let rail: String
        if let width = FishSettings.railWidth(defaults) {
            rail = String(format: "%.0f pt%@", width, pinned ? " · pinned" : "")
        } else {
            rail = "default"
        }
        let persistent = Profile.persistent.identifier?.uuidString ?? "missing"
        return """
        Launches    \(launches)
        Browser     none · no WebKit page or JS
        Material    \(materialName()) (resolved from Auto)
        Settings    schema \(FishSettings.schema(defaults))
        Shield      \(shield ? "on" : "off") · \(exceptions) exception(s)
        Rail        \(rail)
        Profiles    ephemeral · persistent \(persistent.prefix(8))…
        """
    }

    private func content() -> NSViewController {
        let view = NSView(frame: NSRect(x: 0, y: 0, width: 300, height: 250))
        let stack = NSStackView()
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 12
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 18),
            stack.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -18),
            stack.topAnchor.constraint(equalTo: view.topAnchor, constant: 18),
            stack.bottomAnchor.constraint(equalTo: view.bottomAnchor, constant: -18),
        ])

        let heading = NSTextField(labelWithString: "FishKit Status")
        heading.font = .systemFont(ofSize: 16, weight: .semibold)
        stack.addArrangedSubview(heading)

        let details = NSTextField(wrappingLabelWithString: settingsText())
        details.font = .monospacedSystemFont(ofSize: 11, weight: .regular)
        details.textColor = .secondaryLabelColor
        details.isSelectable = true
        stack.addArrangedSubview(details)

        let relaunch = NSButton(title: "Relaunch", target: self, action: #selector(relaunch))
        let quit = NSButton(title: "Quit", target: self, action: #selector(quit))
        for button in [relaunch, quit] {
            button.bezelStyle = .rounded
            stack.addArrangedSubview(button)
        }
        stack.setCustomSpacing(20, after: details)
        let controller = NSViewController()
        controller.view = view
        return controller
    }

    @objc private func relaunch() {
        let configuration = NSWorkspace.OpenConfiguration()
        configuration.activates = true
        NSWorkspace.shared.openApplication(at: Bundle.main.bundleURL, configuration: configuration) { _, _ in
            DispatchQueue.main.async { NSApp.terminate(nil) }
        }
    }

    @objc private func quit() { NSApp.terminate(nil) }
}
