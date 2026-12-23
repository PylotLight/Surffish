import Foundation
import WebKit

// No application, browser window, network request or default store.
@main
struct Stores {
    static let url = URL(string: "https://profile.fishkit.invalid/")!
    enum Failure: Error { case invalidProbe, missingCookie, unexpectedCookie, writeFailed, isolationFailed }

    @MainActor
    static func read(_ store: WKWebsiteDataStore) async -> [String] {
        let cookies = await store.httpCookieStore.allCookies()
        return cookies.filter { $0.domain == url.host && $0.name == "fishkit" }.map(\.value)
    }

    @MainActor
    static func write(_ value: String, to store: WKWebsiteDataStore) async throws {
        let cookie = HTTPCookie(properties: [
            .originURL: url, .path: "/", .name: "fishkit", .value: value,
            .secure: "TRUE", .expires: Date(timeIntervalSinceNow: 3600)
        ])!
        await store.httpCookieStore.setCookie(cookie)
        let saved = await read(store)
        guard saved == [value] else { throw Failure.writeFailed }
    }

    @MainActor
    static func main() async {
        do { try await run() }
        catch {
            print("Storage probe failed: \(error)")
            exit(1)
        }
    }

    @MainActor
    static func run() async throws {
        if CommandLine.arguments.count == 3 {
            guard Bundle.main.bundleIdentifier == "com.pylotlight.fishkit.StoreProbe",
                  let id = UUID(uuidString: CommandLine.arguments[2]),
                  id.uuidString.hasPrefix("F15C0000-") else { throw Failure.invalidProbe }
            let phase = CommandLine.arguments[1]
            if phase == "cleanup" {
                // Initialize WebKit before invoking its class-level removal API.
                _ = WKWebsiteDataStore.nonPersistent()
                try await WKWebsiteDataStore.remove(forIdentifier: id)
                return
            }
            let disk = WKWebsiteDataStore(forIdentifier: id)
            precondition(disk.isPersistent && disk.identifier == id)
            let existing = await read(disk)
            switch phase {
            case "write":
                guard existing.isEmpty else { throw Failure.unexpectedCookie }
                try await write("disk", to: disk)
                // The set completion alone does not establish disk durability.
                try await Task.sleep(for: .seconds(3))
            case "reopen":
                guard existing == ["disk"] else { throw Failure.missingCookie }
                let isolated = await read(.nonPersistent())
                guard isolated.isEmpty else { throw Failure.isolationFailed }
                await disk.removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast)
                try await Task.sleep(for: .seconds(3))
            case "confirm":
                guard existing.isEmpty else { throw Failure.unexpectedCookie }
            default: throw Failure.invalidProbe
            }
            return
        }
        let first = WKWebsiteDataStore.nonPersistent()
        let second = WKWebsiteDataStore.nonPersistent()
        precondition(!first.isPersistent && !second.isPersistent)
        try await write("first", to: first)
        let initial = await read(second)
        guard initial.isEmpty else { throw Failure.isolationFailed }
        try await write("second", to: second)
        await first.removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast)
        let cleared = await read(first)
        let independent = await read(second)
        guard cleared.isEmpty && independent == ["second"] else { throw Failure.isolationFailed }
        print("Passed WebKit ephemeral cookie isolation and selective clearing")
    }
}
