enum Message: UInt32, CaseIterable {
    case first = 1, second, toggleRail
}

struct Model {
    private(set) var bits: UInt32 = 0
    var selection: Int { Int(bits & 1) }
    var expanded: Bool { bits & 2 != 0 }

    mutating func send(_ message: Message) {
        #if BLOOD
        let next = fish_step(bits, message.rawValue)
        precondition(blood_last_trap_code() == 0 && next < 4, "Invalid Blood transition")
        bits = next
        #else
        // Independent Swift control for the four-state interop probe.
        switch message {
        case .first: bits &= 2
        case .second: bits |= 1
        case .toggleRail: bits ^= 2
        }
        #endif
    }
}

func withRuntime(_ body: () -> Void) {
    #if BLOOD
    precondition(blood_thread_enter() == 0)
    defer { blood_thread_leave() }
    #endif
    body()
}

enum Material: String, CaseIterable {
    case automatic = "Auto", glass = "Glass", sidebar = "Vibrancy", opaque = "Opaque"

    func resolved(hasGlass: Bool, reduceTransparency: Bool) -> Material {
        if reduceTransparency { return .opaque }
        switch self {
        case .automatic, .glass: return hasGlass ? .glass : .sidebar
        default: return self
        }
    }
}
