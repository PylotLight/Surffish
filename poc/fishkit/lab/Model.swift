enum Message: UInt32 {
    case open = 1, select, close, begin, cancel, complete, toggleRail
}

enum Command: UInt32 {
    case ignore, render, create, destroy, track, stop, commit
}

struct Tab {
    let id: UInt32
    let pending: UInt32
}

struct Model {
    // Value-only C ABI: clock, selected ID, rail, two (ID, request) pairs.
    private var words = [UInt32](repeating: 0, count: 7)
    var selected: UInt32 { words[1] }
    var expanded: Bool { words[2] != 0 }
    var slots: [Tab] {
        [3, 5].map { Tab(id: words[$0], pending: words[$0 + 1]) }
    }

    func pending(_ id: UInt32) -> UInt32 {
        slots.first { $0.id == id }?.pending ?? 0
    }

    mutating func send(_ message: Message, id: UInt32 = 0, request: UInt32 = 0) -> Command {
        #if BLOOD
        let result = words.withUnsafeMutableBufferPointer {
            fish_step($0.baseAddress, $0.count, message.rawValue, id, request)
        }
        precondition(blood_last_trap_code() == 0, "Blood transition trapped")
        guard let command = Command(rawValue: result) else { preconditionFailure("Invalid command") }
        return command
        #else
        // Keep the Swift-only control runnable without the generated header.
        if message == .toggleRail {
            words[2] ^= 1
            return .render
        }
        if message == .open {
            guard words[0] < .max, let empty = [3, 5].first(where: { words[$0] == 0 }) else { return .ignore }
            words[0] += 1
            words[empty] = words[0]
            words[1] = words[0]
            return .create
        }
        guard id != 0, let slot = [3, 5].first(where: { words[$0] == id }) else { return .ignore }
        switch message {
        case .select:
            words[1] = id
            return .render
        case .close:
            words[slot] = 0
            words[slot + 1] = 0
            if selected == id { words[1] = words[slot == 3 ? 5 : 3] }
            return .destroy
        case .begin:
            guard words[0] < .max else { return .ignore }
            words[0] += 1
            words[slot + 1] = words[0]
            return .track
        case .cancel, .complete:
            guard request != 0, words[slot + 1] == request else { return .ignore }
            words[slot + 1] = 0
            return message == .cancel ? .stop : .commit
        default: return .ignore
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
