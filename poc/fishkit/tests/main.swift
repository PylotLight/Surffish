import Foundation
import CoreGraphics

final class Request {}

withRuntime {
    var model = Model()
    func expect(_ msg: Message, _ command: Command, _ id: UInt32 = 0, _ token: UInt32 = 0) {
        let actual = model.send(msg, id: id, request: token)
        precondition(actual == command, "\(msg): expected \(command), received \(actual)")
    }
    expect(.open, .create)
    let first = model.selected
    expect(.begin, .track, first)
    let old = model.pending(first)
    expect(.open, .create)
    let second = model.selected
    expect(.open, .ignore)
    expect(.toggleRail, .render)
    precondition(model.expanded && model.selected == second)
    expect(.select, .render, first)
    expect(.close, .destroy, first)
    precondition(model.selected == second)
    expect(.open, .create)
    let replacement = model.selected
    precondition(replacement > second && model.slots[0].id == replacement)
    expect(.begin, .track, replacement)
    let superseded = model.pending(replacement)
    expect(.complete, .ignore, first, old)
    expect(.close, .ignore, first)
    expect(.begin, .track, replacement)
    let latest = model.pending(replacement)
    expect(.complete, .ignore, replacement, superseded)
    expect(.cancel, .ignore, replacement, superseded)
    expect(.complete, .ignore, second, latest)
    precondition(model.pending(replacement) == latest)
    expect(.cancel, .stop, replacement, latest)
    expect(.complete, .ignore, replacement, latest)
    expect(.begin, .track, second)
    let background = model.pending(second)
    expect(.complete, .commit, second, background)
    expect(.complete, .ignore, second, background)
    precondition(model.selected == replacement && model.pending(second) == 0)
    expect(.close, .destroy, second)
    expect(.close, .destroy, replacement)
    precondition(model.selected == 0 && model.slots.allSatisfy { $0.id == 0 })
    expect(.open, .create)
    precondition(model.selected > replacement)
    #if BLOOD
    for invalid: [UInt32] in [[0], [2, 1, 0, 1, 0, 1, 0], [1, 2, 0, 1, 0, 0, 0],
                              [.max, 0, 0, 0, 0, 0, 0]] {
        var buffer = invalid
        let result = buffer.withUnsafeMutableBufferPointer { fish_step($0.baseAddress, $0.count, 1, 0, 0) }
        precondition(result == 0 && buffer == invalid && blood_last_trap_code() == 0)
    }
    #endif
    for material in Material.allCases {
        for available in [false, true] {
            precondition(material.resolved(hasGlass: available, reduceTransparency: true) == .opaque)
        }
    }
    precondition(Material.automatic.resolved(hasGlass: true, reduceTransparency: false) == .glass)
    precondition(Material.glass.resolved(hasGlass: false, reduceTransparency: false) == .sidebar)
    print("Passed lifecycle, delayed callback and material checks")

    var state = Model()
    var loads = LoadRegistry<Request>()
    precondition(state.send(.open) == .create)
    let anchor = state.selected
    for iteration in 0..<1000 {
        precondition(state.send(.open) == .create)
        let page = state.selected
        let stale = Request()
        precondition(loads.start(stale, id: page, model: &state))
        weak var retained: Request?
        do {
            let current = Request()
            retained = current
            precondition(loads.start(current, id: page, model: &state))
            precondition(!loads.complete(stale, id: page, model: &state))
            precondition(state.pending(page) > 0 && loads.count == 1)
            switch iteration % 3 {
            case 0: precondition(loads.cancel(page, model: &state))
            case 1: precondition(loads.complete(current, id: page, model: &state))
            default: break // close in flight
            }
            precondition(loads.close(page, model: &state))
            precondition(!loads.complete(current, id: page, model: &state))
            precondition(!loads.start(stale, id: page, model: &state))
        }
        precondition(retained == nil && loads.count == 0 && state.selected == anchor)
    }
    print("Passed 1,000 cycles with superseded, cancelled and closed native request doubles")

    var soak = Model()
    var soakLoads = LoadRegistry<Request>()
    var soakIcons = DocumentRequests()
    for _ in 0..<100 {
        if soak.selected == 0 { precondition(soak.send(.open) == .create) }
        let page = soak.selected
        let request = Request()
        precondition(soakLoads.start(request, id: page, model: &soak))
        let iconToken = soak.pending(page)
        soakIcons.begin(page, token: iconToken)
        precondition(soakLoads.complete(request, id: page, model: &soak))
        precondition(soakIcons.accept(page, token: iconToken))
        precondition(soakLoads.close(page, model: &soak))
        precondition(soakLoads.count == 0)
    }
    print("Passed P03 100 open/load/complete/close transitions returning to baseline")
}

for invalid in ["", "  ", "file:///etc/hosts", "data:text/plain,hello", "javascript:alert(1)",
                "mailto:hello@example.org", "webkit-extension://id", "https://name:pass@example.org",
                "/tmp/page.html", "https://bad host", "http://localhost:70000", "https://a\nb"] {
    precondition(Navigation.address(invalid) == nil, "accepted \(invalid)")
}
precondition(Navigation.address(" example.org ")?.absoluteString == "https://example.org")
precondition(Navigation.address("http://127.0.0.1:8123/a?q=1")?.port == 8123)
precondition(Navigation.address("localhost:8123")?.port == 8123)
let link = URL(string: "https://example.org")
precondition(Navigation.popup(remaining: 1, userLink: true, url: link))
precondition(!Navigation.popup(remaining: 0, userLink: true, url: link))
precondition(!Navigation.popup(remaining: 1, userLink: false, url: link))
precondition(!Navigation.popup(remaining: 1, userLink: true, url: URL(string: "file:///")))
precondition(Profile.ephemeral.identifier == nil && Profile.persistent.identifier != nil)
for size in [CGSize(width: 800, height: 480), CGSize(width: 1100, height: 760), CGSize(width: 1440, height: 900)] {
    for rail in [false, true] {
        for shelf in [false, true] {
            for preferred: CGFloat in [1, 190, 900] {
                let metrics = FrameMetrics(size: size, preferredRail: preferred, expanded: rail,
                                           shelfOpen: shelf, focused: false)
                precondition(metrics.page.width >= FrameMetrics.minimumPage)
                precondition(metrics.page.maxY == size.height - 37)
                precondition(metrics.page.maxX == size.width - (shelf ? 218 : 8))
                precondition(metrics.page.minX == (rail ? metrics.railWidth : 58))
                precondition(metrics.addressWidth <= min(380, size.width - 480))
            }
        }
    }
}
print("Passed navigation, profile isolation policy and 36 frame layouts")

var icons = DocumentRequests()
icons.begin(1, token: 2)
icons.begin(1, token: 3)
precondition(!icons.accept(1, token: 2))
precondition(icons.accept(1, token: 3))
precondition(!icons.accept(1, token: 3))
icons.begin(1, token: 4)
icons.invalidate(1)
icons.begin(5, token: 6)
precondition(!icons.accept(1, token: 4))
precondition(!icons.accept(5, token: 4))
precondition(icons.accept(5, token: 6))
print("Passed stale, duplicate and detached document callback checks")
