import Foundation

// Optional F6 instrumentation. `bash lab.sh perf` sets FISHKIT_PERF=1;
// normal launches stay quiet and allocate nothing beyond the first mark.
enum Perf {
    private static let start = ProcessInfo.processInfo.systemUptime
    nonisolated(unsafe) private static var usable = false

    static func mark(_ name: String) {
        guard ProcessInfo.processInfo.environment["FISHKIT_PERF"] != nil else { return }
        print("FISHKIT_PERF \(name)=\(ProcessInfo.processInfo.systemUptime - start)")
        fflush(stdout)
    }

    static func firstUsable() {
        guard !usable else { return }
        usable = true
        mark("first-usable")
    }
}
