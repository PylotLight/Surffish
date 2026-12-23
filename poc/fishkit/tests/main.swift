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
}
