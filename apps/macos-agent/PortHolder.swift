import Darwin
import Foundation

/// A program of this user that has a port open.
struct PortHolder: Equatable {
    let pid: Int32
    let path: String

    /// A Citadel agent: the packaged one, or one built from source.
    var isAgent: Bool { AgentProcesses.names.contains(URL(fileURLWithPath: path).lastPathComponent) }

    /// What a person calls it: the outermost app it is inside, otherwise the program's own name.
    var name: String? {
        let parts = path.split(separator: "/").map(String.init)
        if let app = parts.first(where: { $0.hasSuffix(".app") && $0.count > 4 }) { return String(app.dropLast(4)) }
        return parts.last
    }
}

/// One socket open on the agent's port, and who has it.
struct PortSocket: Equatable {
    enum Transport { case tcp, udp }
    let transport: Transport
    /// Bound to the agent's own address, rather than to every address of this Mac.
    let exact: Bool
    let holder: PortHolder
}

/// Who holds the agent's port, read from the process table (libproc). Nothing connects to the port.
/// Another user's processes cannot be read, so their sockets are not listed.
struct PortTable {
    let host: String
    let port: UInt16

    /// This user's sockets that receive what is sent to host:port.
    func sockets() -> [PortSocket] {
        var address = in_addr()
        guard inet_pton(AF_INET, host, &address) == 1 else { return [] }
        return AgentProcesses.all(ofUser: getuid()).flatMap { pid -> [PortSocket] in
            let open = Self.descriptors(of: pid).compactMap { Self.socket($0, of: pid) }
                .compactMap { matching($0, address) }
            guard !open.isEmpty, let path = AgentProcesses.path(of: pid) else { return [] }
            return open.map { PortSocket(transport: $0.0, exact: $0.1, holder: PortHolder(pid: pid, path: path)) }
        }
    }

    /// The one program that answers a connection to host:port; nil when that is not certain.
    /// A socket on the address itself is preferred by the system to one on every address.
    func answering() -> PortHolder? { Self.answering(sockets()) }

    static func answering(_ sockets: [PortSocket]) -> PortHolder? {
        let tcp = sockets.filter { $0.transport == .tcp }
        let exact = tcp.filter(\.exact)
        let holders = (exact.isEmpty ? tcp : exact).map(\.holder)
        guard let first = holders.first, holders.allSatisfy({ $0 == first }) else { return nil }
        return first
    }

    private func matching(_ info: socket_info, _ address: in_addr) -> (PortSocket.Transport, Bool)? {
        let transport: PortSocket.Transport, ends: in_sockinfo
        switch Int(info.soi_kind) {
        case SOCKINFO_TCP:
            guard info.soi_proto.pri_tcp.tcpsi_state == TSI_S_LISTEN else { return nil }
            (transport, ends) = (.tcp, info.soi_proto.pri_tcp.tcpsi_ini)
        case SOCKINFO_IN:
            guard Int32(info.soi_protocol) == IPPROTO_UDP else { return nil }
            (transport, ends) = (.udp, info.soi_proto.pri_in)
        default: return nil
        }
        // The port is in network order in the low half of an int.
        guard UInt16(bigEndian: UInt16(truncatingIfNeeded: ends.insi_lport)) == port,
              ends.insi_vflag & UInt8(INI_IPV4) != 0 else { return nil }
        let local = ends.insi_laddr.ina_46.i46a_addr4.s_addr
        guard local == address.s_addr || local == INADDR_ANY else { return nil }
        return (transport, local == address.s_addr)
    }

    private static func descriptors(of pid: pid_t) -> [Int32] {
        let each = MemoryLayout<proc_fdinfo>.stride
        let needed = proc_pidinfo(pid, PROC_PIDLISTFDS, 0, nil, 0)
        guard needed > 0 else { return [] }
        // Room for files opened between the two calls.
        var files = [proc_fdinfo](repeating: proc_fdinfo(), count: Int(needed) / each + 64)
        let got = proc_pidinfo(pid, PROC_PIDLISTFDS, 0, &files, Int32(files.count * each))
        guard got > 0 else { return [] }
        return files.prefix(Int(got) / each).filter { $0.proc_fdtype == UInt32(PROX_FDTYPE_SOCKET) }.map(\.proc_fd)
    }

    private static func socket(_ file: Int32, of pid: pid_t) -> socket_info? {
        var info = socket_fdinfo()
        let size = Int32(MemoryLayout<socket_fdinfo>.size)
        guard proc_pidfdinfo(pid, file, PROC_PIDFDSOCKETINFO, &info, size) == size else { return nil }
        return info.psi
    }
}
