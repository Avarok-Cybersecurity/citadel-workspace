import Foundation
import Network

/// A WebSocket server on a free port that greets as the agent does and keeps what it is sent.
private final class Greeter {
    private let listener: NWListener
    private(set) var connections = 0
    private(set) var texts: [String] = []

    init(port: UInt16) {
        let parameters = NWParameters.tcp
        parameters.defaultProtocolStack.applicationProtocols.insert(NWProtocolWebSocket.Options(), at: 0)
        parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: NWEndpoint.Port(rawValue: port)!)
        listener = try! NWListener(using: parameters)
        listener.newConnectionHandler = { [weak self] connection in self?.greet(connection) }
        listener.start(queue: .main)
    }

    func stop() { listener.cancel() }

    private func greet(_ connection: NWConnection) {
        connections += 1
        connection.start(queue: .main)
        read(connection)
        let context = NWConnection.ContentContext(identifier: "greeting", metadata: [NWProtocolWebSocket.Metadata(opcode: .text)])
        connection.send(content: Data(#"{"Response":{"ServiceConnectionAccepted":{}}}"#.utf8), contentContext: context, completion: .idempotent)
    }

    private func read(_ connection: NWConnection) {
        connection.receiveMessage { [weak self] data, _, _, error in
            if let data, !data.isEmpty { self?.texts.append(String(decoding: data, as: UTF8.self)) }
            if error == nil { self?.read(connection) }
        }
    }
}

/// The notice stream opens to the agent this app started, and to nothing else.
func testNoticeAccess() {
    withScratch { scratch in
        let log = try! LogFile(at: scratch.appendingPathComponent("log"))
        let port = FakeProgram.freePort(), greeter = Greeter(port: port)
        defer { greeter.stop() }
        // Read on the client's queue, written here.
        let lock = NSLock()
        var answers = false, asked = 0
        /// Only the questions with these numbers are answered yes.
        var only: ClosedRange<Int>?
        /// Runs while the client is connecting, before it has been greeted.
        var whileConnecting: () -> Void = {}
        let access = NoticeAccess(token: "the-token", agentAnswers: {
            lock.lock(); defer { lock.unlock() }
            asked += 1
            if only?.contains(asked) == true { whileConnecting() }
            return only.map { $0.contains(asked) } ?? answers
        })
        let client = NoticeClient(port: port, log: log)
        whileConnecting = { client.askNetwork() }

        client.start(access)
        client.askNetwork()
        client.reportInstall(version: "1.0.0", error: "why")
        wait(2.5)
        check(greeter.connections == 0, "nothing connects while another program has the port")

        lock.lock(); only = (asked + 1)...(asked + 1); lock.unlock()
        check(wait(5) { greeter.connections == 1 }, "it connects once the agent answers")
        client.askNetwork()
        client.reportInstall(version: "1.0.0", error: "why")
        wait(2)
        check(greeter.texts.isEmpty, "a port that changed hands while connecting is sent nothing: \(greeter.texts.count) sent")

        lock.lock(); only = nil; answers = true; lock.unlock()
        check(wait(5) { greeter.texts.contains { $0.contains("NoticeSubscribe") && $0.contains("the-token") } }, "the agent is subscribed to, with the token")
        check(wait(5) { greeter.texts.contains { $0.contains("UpdateInstallResult") } }, "and is given the report that waited")
        client.stop()
    }
}
