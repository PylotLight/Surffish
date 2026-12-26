import Foundation

// Optional F6 instrumentation. `bash lab.sh perf` sets FISHKIT_PERF=1;
// normal launches stay quiet and allocate nothing beyond the first mark.
// Under BLOOD the line format is fishcore's fish_perf_line — the same
// "FISHKIT_PERF name=elapsed" contract tools/perf.ts parses and
// PageHost's fishPerf mirrors — while the host keeps the env gate, the
// clock and the one-shot latch.
enum Perf {
    private static let start = ProcessInfo.processInfo.systemUptime
    nonisolated(unsafe) private static var usable = false

    static func mark(_ name: String) {
        guard ProcessInfo.processInfo.environment["FISHKIT_PERF"] != nil else { return }
        #if BLOOD
        let nameBytes = Array(name.utf8)
        var out = [UInt8](repeating: 0, count: name.count + 48)
        let written = nameBytes.withUnsafeBufferPointer { namePtr in
            out.withUnsafeMutableBufferPointer { outPtr in
                fish_perf_line(namePtr.baseAddress, namePtr.count,
                               ProcessInfo.processInfo.systemUptime - start,
                               outPtr.baseAddress, outPtr.count)
            }
        }
        precondition(blood_last_trap_code() == 0, "Blood perf transition trapped")
        guard written > 0 else { return }
        print(String(decoding: out[0..<Int(written)], as: UTF8.self))
        fflush(stdout)
        #else
        print("FISHKIT_PERF \(name)=\(ProcessInfo.processInfo.systemUptime - start)")
        fflush(stdout)
        #endif
    }

    static func firstUsable() {
        guard !usable else { return }
        usable = true
        mark("first-usable")
    }
}
