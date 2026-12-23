import Foundation

// F13: headless ledger probe. Pins the download record transitions, the
// out-of-range guards and the NSH-shaped summary line without WebKit; the
// native adapter's end-to-end wiring is covered by tests/PageDownloads.m.
@main
struct DownloadsProbe {
    static func main() {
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
        print("Passed download ledger transitions, guards and summary")
    }
}