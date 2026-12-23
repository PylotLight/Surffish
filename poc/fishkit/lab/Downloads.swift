import Foundation

// F13: the download ledger. Both host families mirror every WKDownload their
// pages start — the suggested filename plus whether it is in flight, done or
// failed — so the diagnostics shelf can report the same summary NSH's
// Downloads line shows. Value-shaped and Foundation-only like History and
// Session: it belongs to the Blood replacement backlog.
struct FishDownloadRecord: Equatable {
    enum State: Equatable { case running, done, failed }
    var suggestedFilename: String
    var state: State = .running
}

struct DownloadLedger {
    private(set) var records: [FishDownloadRecord] = []

    var total: Int { records.count }
    var running: Int { records.reduce(0) { $0 + ($1.state == .running ? 1 : 0) } }
    var done: Int { records.reduce(0) { $0 + ($1.state == .done ? 1 : 0) } }
    var failed: Int { records.reduce(0) { $0 + ($1.state == .failed ? 1 : 0) } }

    /// Registers a download WebKit started; returns its slot index.
    @discardableResult
    mutating func begin(suggestedFilename: String) -> Int {
        records.append(FishDownloadRecord(suggestedFilename: suggestedFilename))
        return records.count - 1
    }

    mutating func finish(_ index: Int) {
        guard records.indices.contains(index) else { return }
        records[index].state = .done
    }

    mutating func fail(_ index: Int) {
        guard records.indices.contains(index) else { return }
        records[index].state = .failed
    }

    /// NSH's wording: "Downloads · N · M in flight · D done · F failed".
    var summary: String {
        "Downloads · \(total) · \(running) in flight · \(done) done · \(failed) failed"
    }
}