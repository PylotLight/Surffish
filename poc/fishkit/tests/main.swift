withRuntime {
    for (state, expected) in [[0, 1, 2], [0, 1, 3], [2, 3, 0], [2, 3, 1]].enumerated() {
        for (index, message) in Message.allCases.enumerated() {
            var model = Model()
            if state & 1 != 0 { model.send(.second) }
            if state & 2 != 0 { model.send(.toggleRail) }
            precondition(model.bits == state)
            model.send(message)
            precondition(model.bits == expected[index])
        }
    }
    for material in Material.allCases {
        for available in [false, true] {
            precondition(material.resolved(hasGlass: available, reduceTransparency: true) == .opaque)
        }
    }
    precondition(Material.automatic.resolved(hasGlass: true, reduceTransparency: false) == .glass)
    precondition(Material.glass.resolved(hasGlass: false, reduceTransparency: false) == .sidebar)
    print("Passed 12 transitions and 10 material checks")
}
