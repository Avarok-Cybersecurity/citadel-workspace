import Foundation

/// What the launcher runs, read from Info.plist, where the build writes it. Every key is required:
/// a missing one stops the app with a message rather than guessing an origin or a port.
struct AgentSettings {
    let workspaceURL: URL
    let bindHost: String
    let bindPort: UInt16
    let dataDirectory: URL
    /// Exactly three `host:port` STUN servers, as the agent's --stun-servers takes them.
    let stunServers: String
    /// `.work.avarok.net`: hosted workspaces are one label under it (--tenant-host-suffix).
    let tenantHostSuffix: String
    /// How long the portable identity stays unlocked, whole seconds, as --identity-unlock-idle-secs takes it.
    let identityUnlockIdleSecs: String
    /// When a direct P2P route is trusted and when it falls back to the relay, as --direct-path takes it.
    let directPath: String
    /// Whether the WebTransport path a server offers is measured, as --webtransport takes it.
    let webTransport: String

    init(bundle: Bundle) throws {
        func string(_ key: String) throws -> String {
            guard let v = bundle.object(forInfoDictionaryKey: key) as? String, !v.isEmpty else {
                throw SettingsError.missing(key)
            }
            return v
        }
        let origin = try string("CitadelWorkspaceOrigin")
        guard let url = URL(string: origin), url.scheme == "https", url.host != nil, url.path.isEmpty else {
            throw SettingsError.invalid("CitadelWorkspaceOrigin", origin)
        }
        let bind = try string("CitadelAgentBind")
        let parts = bind.split(separator: ":")
        guard parts.count == 2, let port = UInt16(parts[1]), parts[0] == "127.0.0.1" else {
            // Loopback only: the agent holds decrypted messages and an unauthenticated control plane.
            throw SettingsError.invalid("CitadelAgentBind", bind)
        }
        workspaceURL = url
        bindHost = String(parts[0])
        bindPort = port
        dataDirectory = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent(try string("CitadelAgentDataDirectoryName"), isDirectory: true)
        stunServers = try string("CitadelAgentStunServers")
        // The origin's host, dot-prefixed: scripts/lib/agent-settings.py refuses a plist where the
        // two disagree, and this refuses it too rather than start an agent for the wrong domain.
        let suffix = try string("CitadelTenantHostSuffix")
        guard suffix == "." + (url.host ?? "") else {
            throw SettingsError.invalid("CitadelTenantHostSuffix", suffix)
        }
        tenantHostSuffix = suffix
        let idle = try string("CitadelAgentIdentityUnlockIdleSecs")
        guard let secs = UInt32(idle), secs > 0 else {
            throw SettingsError.invalid("CitadelAgentIdentityUnlockIdleSecs", idle)
        }
        identityUnlockIdleSecs = idle
        directPath = try string("CitadelAgentDirectPath")
        webTransport = try string("CitadelAgentWebTransport")
    }

    /// The same flags the README gives a terminal user, spelled out rather than left to defaults.
    var arguments: [String] {
        ["--bind", "\(bindHost):\(bindPort)",
         "--backend", "filesystem",
         "--data-dir", dataDirectory.path,
         "--allowed-origins", workspaceURL.absoluteString,
         "--tenant-host-suffix", tenantHostSuffix,
         "--stun-servers", stunServers,
         "--identity-unlock-idle-secs", identityUnlockIdleSecs,
         "--direct-path", directPath,
         "--webtransport", webTransport]
    }
}

enum SettingsError: Error, CustomStringConvertible {
    case missing(String)
    case invalid(String, String)
    var description: String {
        switch self {
        case .missing(let k): return "Info.plist has no \(k)"
        case .invalid(let k, let v): return "Info.plist's \(k) is not usable: \(v)"
        }
    }
}

/// ~/Library/Logs/Citadel Agent/agent.log: where Console.app looks, and where "Show Log" opens.
final class LogFile {
    let url: URL
    let handle: FileHandle
    /// Beyond this the log starts over at launch; a crash loop left alone must not fill a disk.
    private static let limit: UInt64 = 10 * 1024 * 1024

    convenience init() throws {
        let dir = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Logs/Citadel Agent", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        try self.init(at: dir.appendingPathComponent("agent.log"))
    }

    /// Opened for appending (O_APPEND): every write lands at the end, whoever else writes the file.
    /// The agent writes it too (its output is this handle), and an update runs two apps at once,
    /// each with its own handle; a plain handle wrote at its own offset, so each app overwrote the
    /// other's lines, and the agent's, mid-file (agent.log, 2026-10-24: "0.11.0 answers; the previo").
    init(at url: URL) throws {
        self.url = url
        let size = (try? FileManager.default.attributesOfItem(atPath: url.path)[.size] as? UInt64) ?? 0
        if size > Self.limit || !FileManager.default.fileExists(atPath: url.path) {
            FileManager.default.createFile(atPath: url.path, contents: nil)
        }
        let fd = open(url.path, O_WRONLY | O_APPEND)
        guard fd >= 0 else { throw SettingsError.invalid("the log file", "\(url.path): \(String(cString: strerror(errno)))") }
        handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
    }

    func write(_ line: String) {
        let stamp = ISO8601DateFormatter().string(from: Date())
        handle.write(Data("[launcher \(stamp)] \(line)\n".utf8))
    }
}

enum PortProbe {
    /// Whether something accepts a TCP connection on host:port right now.
    static func isListening(host: String, port: UInt16) -> Bool {
        let fd = socket(AF_INET, SOCK_STREAM, 0)
        guard fd >= 0 else { return false }
        defer { close(fd) }
        var addr = sockaddr_in()
        addr.sin_family = sa_family_t(AF_INET)
        addr.sin_port = port.bigEndian
        guard inet_pton(AF_INET, host, &addr.sin_addr) == 1 else { return false }
        let result = withUnsafePointer(to: &addr) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                connect(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
            }
        }
        return result == 0
    }
}

extension AgentLink {
    /// The agent's current `<port>.<hash>`, read each time a page is opened.
    static func current(_ settings: AgentSettings) -> String? { read(dataDirectory: settings.dataDirectory) }
}
