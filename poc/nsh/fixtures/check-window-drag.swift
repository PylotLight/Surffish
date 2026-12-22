// From poc/nsh, after building the macOS host and `nsh build`:
//   swift fixtures/check-window-drag.swift
// Requires permission to post mouse events. Opens and closes its own host;
// keep the foreground clear during this short WindowServer test.
import Cocoa

enum CheckError: Error { case inputPermission, noWindow, obscured, windowDidNotMove }

func check() throws {
    guard CGPreflightPostEventAccess() else { throw CheckError.inputPermission }
    let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
    let process = Process()
    process.executableURL = root.appendingPathComponent("target/debug/nsh-app-surffish-nsh-native-macos-host")
    process.arguments = ["--bundle", root.appendingPathComponent(".nsh/out/bundle.nshc").path,
                         "--app-id", "com.surffish.drag-validation", "--name", "Surffish drag check"]
    try process.run()
    defer { if process.isRunning { process.terminate() } }
    typealias WindowInfo = [String: Any]
    func windows() -> [WindowInfo] {
        let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], 0)
        return (list as? [WindowInfo] ?? []).filter { $0[kCGWindowLayer as String] as? Int == 0 }
    }
    func bounds(_ w: WindowInfo) -> CGRect {
        CGRect(dictionaryRepresentation: w[kCGWindowBounds as String] as! CFDictionary) ?? .zero
    }
    func ownWindow() -> WindowInfo? {
        windows().first { $0[kCGWindowOwnerPID as String] as? Int32 == process.processIdentifier && bounds($0).width > 500 }
    }

    let deadline = Date().addingTimeInterval(10)
    while ownWindow() == nil && process.isRunning && Date() < deadline {
        Thread.sleep(forTimeInterval: 0.1)
    }
    // Let the JS bundle load and the window become key: a synthetic drag
    // into a non-key window cannot begin a window-server move.
    Thread.sleep(forTimeInterval: 2.0)
    guard let window = ownWindow() else { throw CheckError.noWindow }
    // Probe drag points across the whole frame: the grip after the brand,
    // the centre spacer, the right side of the band and the rail's
    // background. The drag passes when any of them moves the window.
    let points: [(String, CGPoint)] = {
        let b = bounds(window)
        return [
            ("grip", CGPoint(x: b.minX + 130, y: b.minY + 24)),
            ("centre spacer", CGPoint(x: b.minX + 560, y: b.minY + 24)),
            ("right of band", CGPoint(x: b.minX + b.width - 40, y: b.minY + 24)),
            ("rail background", CGPoint(x: b.minX + 40, y: b.minY + 200)),
        ]
    }()
    func post(_ type: CGEventType, at point: CGPoint, _ offset: CGFloat) {
        let p = CGPoint(x: point.x + offset, y: point.y + offset / 2)
        CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: p, mouseButton: .left)!
            .post(tap: .cghidEventTap)
        Thread.sleep(forTimeInterval: 0.045)
    }
    for (name, point) in points {
        guard let current = ownWindow() else { throw CheckError.noWindow }
        let before = bounds(current)
        let top = windows().first { bounds($0).contains(point) }
        guard top?[kCGWindowNumber as String] as? Int == current[kCGWindowNumber as String] as? Int else {
            print("skip \(name): obscured")
            continue
        }
        post(.mouseMoved, at: point, 0)
        post(.leftMouseDown, at: point, 0)
        post(.leftMouseUp, at: point, 0)
        Thread.sleep(forTimeInterval: 0.3)
        post(.leftMouseDown, at: point, 0)
        for step in 1...12 { post(.leftMouseDragged, at: point, CGFloat(step * 6)) }
        post(.leftMouseUp, at: point, 72)
        Thread.sleep(forTimeInterval: 0.4)
        guard let moved = ownWindow() else { throw CheckError.noWindow }
        let after = bounds(moved)
        print("\(name): \(before) → \(after)")
        if after != before { return }
    }
    throw CheckError.windowDidNotMove
}

do { try check() } catch {
    print("Window drag check: \(error)")
    exit(1)
}
