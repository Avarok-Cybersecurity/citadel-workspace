import Darwin
import Foundation

/// The agent processes running on this Mac that this user can see: any program named as the
/// bundled agent is, whichever app or terminal started it. Read from the process table by
/// executable path (libproc), so nothing in the agent's store is opened to find them, and an agent
/// too old to hold the store's lock is found too. Another user's processes have no readable path.
enum AgentProcesses {
    /// The bundled agent's executable name (main.swift's `forAuxiliaryExecutable`).
    static let executableName = "citadel-agent"
    /// The bundled agent's name, and the one cargo gives it (citadel-workspace-internal-service).
    static let names: Set<String> = [executableName, "citadel-workspace-internal-service"]

    /// The pids of running programs named `name`, other than this process.
    static func alive(named name: String = executableName) -> [Int32] {
        let me = getpid()
        return listed { proc_listallpids($0, $1) }.filter { $0 != me && executable(of: $0) == name }
    }

    /// The pids of every process of `user`.
    static func all(ofUser user: uid_t) -> [Int32] {
        // This one answers in bytes, not in pids.
        listed { proc_listpids(UInt32(PROC_UID_ONLY), user, $0, $1) / Int32(MemoryLayout<pid_t>.size) }
    }

    private static func listed(_ read: (UnsafeMutableRawPointer?, Int32) -> Int32) -> [Int32] {
        let needed = read(nil, 0)
        guard needed > 0 else { return [] }
        // Room for processes started between the two calls.
        var pids = [pid_t](repeating: 0, count: Int(needed) + 64)
        let count = read(&pids, Int32(pids.count * MemoryLayout<pid_t>.size))
        return pids.prefix(Int(max(count, 0))).filter { $0 > 0 }
    }

    /// Sends `signal` to each of `pids`; one already gone is not an error.
    static func signal(_ pids: [Int32], _ signal: Int32) {
        for pid in pids { _ = kill(pid, signal) }
    }

    private static func executable(of pid: pid_t) -> String? {
        path(of: pid).map { URL(fileURLWithPath: $0).lastPathComponent }
    }

    /// The path of `pid`'s executable, or nil when it cannot be read (gone, a zombie, another user's).
    static func path(of pid: pid_t) -> String? {
        var path = [CChar](repeating: 0, count: 4 * Int(MAXPATHLEN))
        guard proc_pidpath(pid, &path, UInt32(path.count)) > 0 else { return nil }
        return String(cString: path)
    }
}
