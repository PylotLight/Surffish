import AppKit

// Background-only drags: never divert traffic-light, field or page input.
final class DragBand: NSView {
    override var mouseDownCanMoveWindow: Bool { true }
    override func mouseDown(with event: NSEvent) { window?.performDrag(with: event) }
}

final class RailGrip: NSView {
    var resize: ((CGFloat) -> Void)?
    override func resetCursorRects() { addCursorRect(bounds, cursor: .resizeLeftRight) }
    override func mouseDragged(with event: NSEvent) { resize?(event.locationInWindow.x) }
}

final class TabButton: NSButton {
    var close: (() -> Void)?
    override func otherMouseDown(with event: NSEvent) {
        if event.buttonNumber == 2 { close?() } else { super.otherMouseDown(with: event) }
    }
    override func menu(for event: NSEvent) -> NSMenu? {
        let menu = NSMenu()
        menu.addItem(withTitle: "Close Tab", action: #selector(closeFromMenu), keyEquivalent: "").target = self
        return menu
    }
    @objc private func closeFromMenu() { close?() }
}

// One rail row: the tab button plus its two move chevrons. The host wires the
// chevrons and resolves the row's own slot index when pressed, so selection,
// close and reorder always act on the tab a row shows after any move.
// Collapsing the rail hides the chevrons and hands their width back to the
// tab button through the swapped constraint sets.
@MainActor
final class TabRow: NSView {
    let tab: TabButton
    let earlier = NSButton()
    let later = NSButton()
    var moveEarlier: (() -> Void)?
    var moveLater: (() -> Void)?
    private var expanded: [NSLayoutConstraint] = []
    private var collapsed: [NSLayoutConstraint] = []
    private var chevronsShown = true

    init(tab: TabButton) {
        self.tab = tab
        super.init(frame: .zero)
        earlier.image = NSImage(systemSymbolName: "chevron.left", accessibilityDescription: "Move tab earlier")
        later.image = NSImage(systemSymbolName: "chevron.right", accessibilityDescription: "Move tab later")
        earlier.toolTip = "Move tab earlier"
        later.toolTip = "Move tab later"
        earlier.target = self
        earlier.action = #selector(moveEarlierPressed)
        later.target = self
        later.action = #selector(moveLaterPressed)
        for view in [tab, earlier, later] { view.translatesAutoresizingMaskIntoConstraints = false }
        // The children must join the row before the constraints below: an
        // anchor with no common ancestor raises inside init, and the launch
        // swallows it — the hosts came up windowless from 0c1fd16 until the
        // cost harness surfaced it (F13 finding).
        addSubview(tab)
        addSubview(earlier)
        addSubview(later)
        let gap: CGFloat = 2
        let chevronWidth: CGFloat = 23
        let chevronHeight: CGFloat = 27
        let edges: [NSLayoutConstraint] = [
            tab.leadingAnchor.constraint(equalTo: leadingAnchor),
            tab.topAnchor.constraint(equalTo: topAnchor),
            tab.bottomAnchor.constraint(equalTo: bottomAnchor),
            earlier.centerYAnchor.constraint(equalTo: centerYAnchor),
            later.centerYAnchor.constraint(equalTo: centerYAnchor),
            earlier.widthAnchor.constraint(equalToConstant: chevronWidth),
            later.widthAnchor.constraint(equalToConstant: chevronWidth),
            earlier.heightAnchor.constraint(equalToConstant: chevronHeight),
            later.heightAnchor.constraint(equalToConstant: chevronHeight),
        ]
        expanded = edges + [
            tab.trailingAnchor.constraint(equalTo: earlier.leadingAnchor, constant: -gap),
            earlier.trailingAnchor.constraint(equalTo: later.leadingAnchor, constant: -gap),
            later.trailingAnchor.constraint(equalTo: trailingAnchor),
        ]
        collapsed = edges + [tab.trailingAnchor.constraint(equalTo: trailingAnchor)]
        NSLayoutConstraint.activate(expanded)
    }
    required init(coder: NSCoder) { fatalError("TabRow is built in code") }

    func setChevrons(shown: Bool) {
        guard shown != chevronsShown else { return }
        chevronsShown = shown
        NSLayoutConstraint.deactivate(shown ? expanded : collapsed)
        NSLayoutConstraint.activate(shown ? collapsed : expanded)
        earlier.isHidden = !shown
        later.isHidden = !shown
    }

    @objc private func moveEarlierPressed() { moveEarlier?() }
    @objc private func moveLaterPressed() { moveLater?() }
}

@MainActor
final class HoverRail: NSView {
    var changed: ((Bool) -> Void)?
    private var tracker: NSTrackingArea?

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let tracker { removeTrackingArea(tracker) }
        let area = NSTrackingArea(rect: .zero, options: [.mouseEnteredAndExited, .activeInKeyWindow, .inVisibleRect],
                                  owner: self)
        addTrackingArea(area)
        tracker = area
    }
    override func mouseEntered(with event: NSEvent) { changed?(true) }
    override func mouseExited(with event: NSEvent) { changed?(false) }
}
