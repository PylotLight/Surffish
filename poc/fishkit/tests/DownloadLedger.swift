import Foundation

// F13: headless ledger probe. Pins the download record transitions, the
// out-of-range guards, the eight-slot ceiling and the NSH-shaped summary
// line without WebKit; under BLOOD it also pins the raw fish_download_step
// ABI (malformed snapshots, the overflow sentinel, bounded transitions).
// The native adapter's end-to-end wiring is covered by tests/PageDownloads.m.
@main
struct DownloadsProbe {
    static func main() {
        #if BLOOD
        precondition(blood_thread_enter() == 0)
        defer { blood_thread_leave() }
        #endif
        var ledger = DownloadLedger()
        precondition(ledger.total == 0 && ledger.running == 0 && ledger.done == 0 && ledger.failed == 0)
        let first = ledger.begin(suggestedFilename: "fishkit-catch.txt")
        let second = ledger.begin(suggestedFilename: "second.txt")
        precondition(first == 0 && second == 1)
        precondition(ledger.total == 2 && ledger.running == 2)
        ledger.finish(first)
        precondition(ledger.done == 1 && ledger.running == 1 && ledger.failed == 0)
        ledger.fail(second)
        precondition(ledger.failed == 1 && ledger.running == 0 && ledger.done == 1)
        // Out-of-range indices are ignored, never crash.
        ledger.finish(9)
        ledger.fail(-1)
        precondition(ledger.records.count == 2)
        precondition(ledger.summary == "Downloads · 2 · 0 in flight · 1 done · 1 failed")
        precondition(DownloadLedger().summary == "Downloads · 0 · 0 in flight · 0 done · 0 failed")
        // Eight slots is the ABI's ceiling: a ninth begin reports -1 and
        // the ledger keeps its first eight records.
        var full = DownloadLedger()
        for index in 0..<DownloadLedger.capacity {
            precondition(full.begin(suggestedFilename: "slot-\(index).txt") == index)
        }
        precondition(full.begin(suggestedFilename: "ninth.txt") == -1)
        precondition(full.total == 8 && full.running == 8 && full.records.count == 8)
        full.finish(0)
        precondition(full.done == 1 && full.running == 7 && full.failed == 0)
        precondition(full.summary == "Downloads · 8 · 7 in flight · 1 done · 0 failed")
        #if BLOOD
        // The raw ABI: malformed snapshots are rejected untouched, and the
        // ninth begin reports the overflow sentinel without mutating.
        func buffer(_ prefix: [UInt32]) -> [UInt32] {
            prefix + [UInt32](repeating: 0, count: 9 - prefix.count)
        }
        for invalid: [UInt32] in [
            [UInt32](repeating: 0, count: 8),
            [UInt32](repeating: 0, count: 10),
            buffer([9]),
            buffer([1, 0, 1]),
            buffer([1, 4]),
            [.max, 0, 0, 0, 0, 0, 0, 0, 0],
        ] {
            var blocked = invalid
            let result = blocked.withUnsafeMutableBufferPointer {
                fish_download_step($0.baseAddress, $0.count, 0, 0)
            }
            precondition(result == 0 && blocked == invalid && blood_last_trap_code() == 0)
        }
        var fresh = [UInt32](repeating: 0, count: 9)
        for expected: UInt32 in 1...8 {
            let id = fresh.withUnsafeMutableBufferPointer {
                fish_download_step($0.baseAddress, $0.count, 0, 0)
            }
            precondition(id == expected && fresh[0] == expected)
        }
        let ceiling = fresh.withUnsafeMutableBufferPointer {
            fish_download_step($0.baseAddress, $0.count, 0, 0)
        }
        precondition(ceiling == UInt32.max && fresh[0] == 8)
        let late = fresh.withUnsafeMutableBufferPointer {
            fish_download_step($0.baseAddress, $0.count, 1, 8)
        }
        precondition(late == 0 && fresh[1] == 0)
        #endif
        print("Passed download ledger transitions, guards, capacity and summary")
    }
}
