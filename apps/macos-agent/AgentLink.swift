import Foundation

/// The link this app opens the web UI with, so a page learns the certificate to pin before it can
/// reach the agent: `<site>#wt=<port>.<hash>`. The agent writes `<data dir>/loopback-wt/link`
/// (citadel-workspace-internal-service browser_transports.rs) and keeps it current as it rotates;
/// this reads it each time a page is opened.
///
/// A fragment never reaches any server. The page tries it only after every hash it already holds
/// has failed, stores it only once it connects, and removes it from the address bar and history.
enum AgentLink {
    /// The file's contents, if they are exactly `<port>.<64 lowercase hex>`.
    static func parse(_ contents: String) -> String? {
        let link = contents.hasSuffix("\n") ? String(contents.dropLast()) : contents
        let parts = link.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 2, (1...5).contains(parts[0].count),
              parts[0].allSatisfy({ $0.isASCII && $0.isNumber }),
              let port = UInt16(parts[0]), port != 0,
              parts[1].count == 64,
              parts[1].allSatisfy({ ("0"..."9").contains($0) || ("a"..."f").contains($0) }) else { return nil }
        return link
    }

    static func file(in dataDirectory: URL) -> URL {
        dataDirectory.appendingPathComponent("loopback-wt", isDirectory: true).appendingPathComponent("link")
    }

    /// The link the agent last wrote; nil when there is none yet or it is not one.
    static func read(dataDirectory: URL) -> String? {
        guard let text = try? String(contentsOf: file(in: dataDirectory), encoding: .utf8) else { return nil }
        return parse(text)
    }

    /// Where this app's own clients reach the agent: its native path, plain ws on loopback, which
    /// the agent refuses to any request carrying an Origin, so no page gets in that way (pages use
    /// WebTransport with the link above). URLSession sends no Origin on a WebSocket task.
    static func nativeURL(port: UInt16) -> URL {
        URL(string: "ws://127.0.0.1:\(port)/")!
    }

    /// `url` with the link as its fragment, or unchanged without one.
    static func adding(_ link: String?, to url: URL) -> URL {
        guard let link, var parts = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return url }
        parts.fragment = "wt=\(link)"
        return parts.url ?? url
    }
}
