import Foundation

/// Who holds a port, read for real programs on free ports.
func testPortHolder() {
    withScratch { scratch in
        let app = FakeProgram.copy(in: scratch, as: "Harbour.app/Contents/Helpers/Inner.app/Contents/MacOS/harbour.backend")
        let agent = FakeProgram.copy(in: scratch, as: AgentProcesses.executableName)
        let port = FakeProgram.freePort(), table = PortTable(host: "127.0.0.1", port: port)
        check(table.sockets().isEmpty && table.answering() == nil, "a free port has no holder")

        for transport in ["tcp", "udp"] {
            let holder = FakeProgram.start(app, ["--hold", transport, "127.0.0.1:\(port)"])
            check(wait(5) { !table.sockets().isEmpty }, "a program holding the \(transport) side is found")
            let found = table.sockets()
            check(found.map(\.holder.pid) == [holder.processIdentifier] && found.allSatisfy(\.exact), "by its pid, on the agent's address")
            check(found.first?.holder.name == "Harbour", "and named by the app it is inside")
            check(found.first?.holder.isAgent == false, "which is not an agent")
            check((table.answering() != nil) == (transport == "tcp"), "only a listening TCP socket answers")
            FakeProgram.stop(holder)
            check(wait(5) { table.sockets().isEmpty }, "and is gone when it ends")
        }

        let wide = FakeProgram.start(app, ["--hold", "tcp", "0.0.0.0:\(port)"])
        check(wait(5) { table.answering()?.pid == wide.processIdentifier }, "a socket on every address answers too")
        check(table.sockets().allSatisfy { !$0.exact }, "and is told apart from one on the agent's address")
        let ours = FakeProgram.start(agent, ["--bind", "127.0.0.1:\(port)"])
        check(wait(5) { table.answering()?.pid == ours.processIdentifier }, "the agent on its own address answers beside it")
        check(table.answering()?.isAgent == true, "and is known as an agent")
        FakeProgram.stop(ours); FakeProgram.stop(wide)
    }
    let source = PortHolder(pid: 1, path: "/x/target/release/citadel-workspace-internal-service")
    check(source.isAgent && source.name == "citadel-workspace-internal-service", "an agent built from source is an agent")
    let one = PortHolder(pid: 1, path: "/x/a"), two = PortHolder(pid: 2, path: "/x/b")
    let shared = [one, two].map { PortSocket(transport: .tcp, exact: true, holder: $0) }
    check(PortTable.answering(shared) == nil, "two programs on one address: which answers is not certain")
}
