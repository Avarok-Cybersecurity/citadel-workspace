import Darwin
import Foundation

/// The agent processes running on this Mac that this user can see: any program named as the
/// bundled agent is, whichever app or terminal started it. Read from the process table by
/// executable path (libproc), so nothing in the agent's store is opened to find them, and an agent
/// too old to hold the store's lock is found too. Another user's processes have no readable path.
enum AgentProcesses {
    /// The bundled agent's executable name (main.swift's `forAuxiliaryExecutable`).
    static let executableName = "citadel-agent"

    /// The pids of running programs named `name`, other than this process.
    static func alive(named name: String = executableName) -> [Int32] {
        let needed = proc_listallpids(nil, 0)
        guard needed > 0 else { return [] }
        // Room for processes started between the two calls.
        var pids = [pid_t](repeating: 0, count: Int(needed) + 64)
        let listed = proc_listallpids(&pids, Int32(pids.count * MemoryLayout<pid_t>.size))
        guard listed > 0 else { return [] }
        let me = getpid()
        return pids.prefix(Int(listed)).filter { $0 > 0 && $0 != me && executable(of: $0) == name }
    }

    /// Sends `signal` to each of `pids`; one already gone is not an error.
    static func signal(_ pids: [Int32], _ signal: Int32) {
        for pid in pids { _ = kill(pid, signal) }
    }

    /// The last path component of `pid`'s executable, or nil when it cannot be read (gone, a
    /// zombie, another user's).
    private static func executable(of pid: pid_t) -> String? {
        var path = [CChar](repeating: 0, count: 4 * Int(MAXPATHLEN))
        guard proc_pidpath(pid, &path, UInt32(path.count)) > 0 else { return nil }
        return URL(fileURLWithPath: String(cString: path)).lastPathComponent
    }
}
