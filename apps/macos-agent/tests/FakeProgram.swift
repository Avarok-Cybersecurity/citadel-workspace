import Darwin
import Foundation

/// Copies of the test program that hold a port: as the agent (`--bind host:port`, the launcher's
/// own arguments) or as any other program (`--hold tcp|udp|both host:port`).
enum FakeProgram {
    static func runIfAsked(_ arguments: [String]) {
        guard arguments.count > 2 else { return }
        switch arguments[1] {
        case "--bind":
            let program = URL(fileURLWithPath: arguments[0])
            // Beside the program: how long it takes to open its port, and whether it stops first.
            if let wait = try? String(contentsOf: program.appendingPathExtension("wait"), encoding: .utf8) {
                Thread.sleep(forTimeInterval: Double(wait)!)
            }
            hold([SOCK_STREAM, SOCK_DGRAM], arguments[2])
        case "--hold":
            hold(arguments[2] == "tcp" ? [SOCK_STREAM] : arguments[2] == "udp" ? [SOCK_DGRAM] : [SOCK_STREAM, SOCK_DGRAM], arguments[3])
        default: return
        }
    }

    /// Opens the sockets as the agent does, and exits with 1 when one is taken.
    private static func hold(_ types: [Int32], _ endpoint: String) -> Never {
        let parts = endpoint.split(separator: ":")
        for type in types {
            let (file, error) = open(type, String(parts[0]), UInt16(parts[1])!)
            guard error == 0 else { exit(1) }
            if type == SOCK_STREAM { listen(file, 16) }
        }
        // Outlives no test run: the parent ending ends it.
        while getppid() != 1 { usleep(100_000) }
        exit(0)
    }

    static func open(_ type: Int32, _ host: String, _ port: UInt16) -> (file: Int32, error: Int32) {
        let file = socket(AF_INET, type, 0)
        if type == SOCK_STREAM {
            var on: Int32 = 1
            setsockopt(file, SOL_SOCKET, SO_REUSEADDR, &on, socklen_t(MemoryLayout<Int32>.size))
        }
        var address = sockaddr_in()
        address.sin_family = sa_family_t(AF_INET)
        address.sin_port = port.bigEndian
        inet_pton(AF_INET, host, &address.sin_addr)
        let size = socklen_t(MemoryLayout<sockaddr_in>.size)
        let bound = withUnsafePointer(to: &address) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(file, $0, size) }
        }
        return (file, bound == 0 ? 0 : errno)
    }

    /// A port nobody has, for TCP and UDP. Never the agent's own.
    static func freePort() -> UInt16 {
        while true {
            let port = UInt16.random(in: 20000...48000)
            let tcp = open(SOCK_STREAM, "127.0.0.1", port), udp = open(SOCK_DGRAM, "127.0.0.1", port)
            close(tcp.file); close(udp.file)
            if tcp.error == 0, udp.error == 0 { return port }
        }
    }

    /// This program copied to `path` under `directory`.
    static func copy(in directory: URL, as path: String) -> URL {
        let copy = directory.appendingPathComponent(path)
        try! FileManager.default.createDirectory(at: copy.deletingLastPathComponent(), withIntermediateDirectories: true)
        try! FileManager.default.copyItem(at: Bundle.main.executableURL!, to: copy)
        return copy
    }

    static func start(_ program: URL, _ arguments: [String]) -> Process {
        let process = Process()
        process.executableURL = program
        process.arguments = arguments
        try! process.run()
        return process
    }

    static func stop(_ process: Process) {
        kill(process.processIdentifier, SIGKILL)
        process.waitUntilExit()
    }
}

/// Runs the main queue until `done`, or for `seconds`; whether it was done.
@discardableResult
func wait(_ seconds: TimeInterval, until done: () -> Bool = { false }) -> Bool {
    let end = Date().addingTimeInterval(seconds)
    while !done() {
        guard Date() < end else { return false }
        RunLoop.main.run(until: Date().addingTimeInterval(0.02))
    }
    return true
}

func withScratch(_ body: (URL) -> Void) {
    let directory = FileManager.default.temporaryDirectory.resolvingSymlinksInPath()
        .appendingPathComponent("citadel-port-\(UUID().uuidString)")
    try! FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: directory) }
    body(directory)
}
