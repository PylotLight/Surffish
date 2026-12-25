import Foundation

// F13: the download ledger. Both host families mirror every WKDownload their
// pages start — the suggested filename plus whether it is in flight, done or
// failed — so the diagnostics shelf can report the same summary NSH's
// Downloads line shows. Under BLOOD the state machine is fishcore's
// fish_download_step: Blood owns the record count and the eight state codes
// in a value-only word snapshot (words[0] is the count, words[1 + i] is
// slot i's state: 0 running, 1 done, 2 failed, 3 cancelled); Swift keeps the
// filenames and the summary wording. Eight slots like the tab reducer — a
// ninth begin reports the overflow sentinel and the host drops the record.
struct FishDownloadRecord: Equatable {
    enum State: Equatable { case running, done, failed }
    var suggestedFilename: String
    var state: State = .running
}

struct DownloadLedger {
    static var capacity: Int { 8 }
    // Value-only C ABI: the record count plus eight state codes. Slots at or
    // beyond the count stay zeroed, so the snapshot stays well-formed.
    private var words = [UInt32](repeating: 0, count: 9)
    private var filenames: [String] = []

    var total: Int { Int(words[0]) }
    var running: Int { countStates(0) }
    var done: Int { countStates(1) }
    var failed: Int { countStates(2) }

    var records: [FishDownloadRecord] {
        (0..<total).map { index in
            FishDownloadRecord(suggestedFilename: filenames[index], state: state(at: index))
        }
    }

    private func countStates(_ code: UInt32) -> Int {
        var count = 0
        for index in 0..<total where words[1 + index] == code { count += 1 }
        return count
    }

    // Code 3 (cancelled) belongs to the app-side ledger; the lab API never
    // produces it, so one folding into running keeps the mapping total.
    private func state(at index: Int) -> FishDownloadRecord.State {
        switch words[1 + index] {
        case 1: return .done
        case 2: return .failed
        default: return .running
        }
    }

    /// Registers a download WebKit started; returns its slot index, or -1
    /// once the eight slots are full.
    @discardableResult
    mutating func begin(suggestedFilename: String) -> Int {
        #if BLOOD
        let id = words.withUnsafeMutableBufferPointer {
            fish_download_step($0.baseAddress, $0.count, 0, 0)
        }
        precondition(blood_last_trap_code() == 0, "Blood download transition trapped")
        guard id != UInt32.max else { return -1 }
        filenames.append(suggestedFilename)
        return Int(id) - 1
        #else
        // Keep the Swift-only ledger runnable without the generated header.
        guard total < DownloadLedger.capacity else { return -1 }
        words[1 + Int(words[0])] = 0
        words[0] += 1
        filenames.append(suggestedFilename)
        return total - 1
        #endif
    }

    mutating func finish(_ index: Int) {
        guard index >= 0, index < total else { return }
        #if BLOOD
        let applied = words.withUnsafeMutableBufferPointer {
            fish_download_step($0.baseAddress, $0.count, 1, UInt32(index))
        }
        precondition(blood_last_trap_code() == 0, "Blood download transition trapped")
        precondition(applied == 1, "Blood rejected a bounded finish")
        #else
        words[1 + index] = 1
        #endif
    }

    mutating func fail(_ index: Int) {
        guard index >= 0, index < total else { return }
        #if BLOOD
        let applied = words.withUnsafeMutableBufferPointer {
            fish_download_step($0.baseAddress, $0.count, 2, UInt32(index))
        }
        precondition(blood_last_trap_code() == 0, "Blood download transition trapped")
        precondition(applied == 1, "Blood rejected a bounded fail")
        #else
        words[1 + index] = 2
        #endif
    }

    /// NSH's wording: "Downloads · N · M in flight · D done · F failed".
    var summary: String {
        "Downloads · \(total) · \(running) in flight · \(done) done · \(failed) failed"
    }
}
