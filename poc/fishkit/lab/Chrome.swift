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
