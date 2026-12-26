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
    precondition(model.count == 2 && model.slots.map(\.id) == [first, second])
    expect(.complete, .commit, first, old)
    precondition(model.pending(first) == 0)
    for _ in 0..<6 { expect(.open, .create) }
    expect(.open, .ignore)
    precondition(model.count == 8 && model.slots.first?.id == first)
    expect(.move, .render, second, 0)
    precondition(model.slots.map(\.id) == [second, first] + model.slots.dropFirst(2).map(\.id))
    expect(.move, .ignore, second, 0)
    expect(.move, .ignore, second, 8)
    expect(.select, .render, second)
    expect(.close, .destroy, second)
    precondition(model.count == 7 && model.selected == first && model.slots.first?.id == first)
    let victim = model.slots[3].id
    expect(.close, .destroy, victim)
    precondition(model.selected == first && model.count == 6 && !model.slots.contains { $0.id == victim })
    expect(.open, .create)
    expect(.open, .create)
    precondition(model.count == 8)
    expect(.open, .ignore)
    let live = model.slots[2].id
    expect(.begin, .track, live)
    let superseded = model.pending(live)
    expect(.begin, .track, live)
    let latest = model.pending(live)
    expect(.move, .render, live, 0)
    expect(.complete, .ignore, live, superseded)
    expect(.cancel, .ignore, live, superseded)
    expect(.complete, .commit, live, latest)
    precondition(model.pending(live) == 0 && model.slots.first?.id == live)
    let chosen = model.selected
    expect(.toggleRail, .render)
    precondition(model.expanded && model.selected == chosen)
    for id in model.slots.map(\.id) { expect(.close, .destroy, id) }
    precondition(model.count == 0 && model.selected == 0 && model.slots.isEmpty)
    expect(.open, .create)
    precondition(model.selected > first)
    #if BLOOD
    func buffer(_ prefix: [UInt32]) -> [UInt32] {
        prefix + [UInt32](repeating: 0, count: 20 - prefix.count)
    }
    for invalid: [UInt32] in [
        [UInt32](repeating: 0, count: 19),
        [UInt32](repeating: 0, count: 21),
        buffer([0, 0, 2, 1, 1, 0]),
        buffer([0, 0, 0, 9, 1, 0]),
        buffer([1, 1, 0, 1, 1, 0, 3, 0]),
        [.max, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    ] {
        var blocked = invalid
        let result = blocked.withUnsafeMutableBufferPointer {
            fish_step($0.baseAddress, $0.count, 1, 0, 0)
        }
        precondition(result == 0 && blocked == invalid && blood_last_trap_code() == 0)
    }
    var fresh = [UInt32](repeating: 0, count: 20)
    let opened = fresh.withUnsafeMutableBufferPointer {
        fish_step($0.baseAddress, $0.count, 1, 0, 0)
    }
    precondition(opened == 2 && fresh[0] == 1 && fresh[1] == 1 && fresh[3] == 1 && fresh[4] == 1)
    #endif
    for material in Material.allCases {
        for available in [false, true] {
            precondition(material.resolved(hasGlass: available, reduceTransparency: true) == .opaque)
        }
    }
    precondition(Material.automatic.resolved(hasGlass: true, reduceTransparency: false) == .glass)
    precondition(Material.glass.resolved(hasGlass: false, reduceTransparency: false) == .sidebar)
    print("Passed ordered tab identities, reorder, capacity, selection and material checks")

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

// F10: the lab history ledger — record order, dedupe, the caps and the
// prefix suggestions, pinned on both the Swift mirror and the Blood export.
do {
    UserDefaults.standard.removeObject(forKey: "fishkit.history.ephemeral")
    let historyProfile = Profile.ephemeral
    precondition(History.load(historyProfile).isEmpty)
    History.record(URL(string: "https://one.test")!, profile: historyProfile)
    History.record(URL(string: "https://two.test/x")!, profile: historyProfile)
    precondition(History.load(historyProfile) == ["https://two.test/x", "https://one.test"])
    // Re-recording moves the URL up and dedupes it.
    History.record(URL(string: "https://one.test")!, profile: historyProfile)
    precondition(History.load(historyProfile) == ["https://one.test", "https://two.test/x"])
    precondition(History.suggestions("HTTPS://TWO", profile: historyProfile) == ["https://two.test/x"])
    precondition(History.suggestions("one.test", profile: historyProfile) == ["https://one.test"])
    precondition(History.suggestions("   ", profile: historyProfile).isEmpty)
    // The 200-entry cap and the eight-suggestion cap hold.
    for index in 0..<210 {
        History.record(URL(string: "https://cap.test/\(index)")!, profile: historyProfile)
    }
    precondition(History.load(historyProfile).count == 200)
    precondition(History.load(historyProfile).first == "https://cap.test/209")
    let capped = History.suggestions("cap.test", profile: historyProfile)
    precondition(capped.count == 8 && capped.first == "https://cap.test/209")
    print("Passed history ordering, dedupe, caps and prefix suggestions")
}

// F10: the lab session record — value-only round-trips, empty records and
// corrupt data falling back to the host's default launch, on both paths.
do {
    UserDefaults.standard.removeObject(forKey: "fishkit.session.ephemeral")
    let sessionProfile = Profile.ephemeral
    precondition(Session.load(sessionProfile) == nil)
    Session.save(SessionRecord(urls: ["https://a.test", "https://b.test"], selected: 1, pinned: true),
                 profile: sessionProfile)
    precondition(Session.load(sessionProfile)
                 == SessionRecord(urls: ["https://a.test", "https://b.test"], selected: 1, pinned: true))
    Session.save(SessionRecord(urls: [], selected: 0, pinned: false), profile: sessionProfile)
    precondition(Session.load(sessionProfile) == SessionRecord())
    UserDefaults.standard.set(Data([9]), forKey: "fishkit.session.ephemeral")
    precondition(Session.load(sessionProfile) == nil)
    print("Passed session round-trips, empty records and corrupt-data fallback")
}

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
