import Foundation

/// The launcher with a fake agent on a free port: this app's own settings, that port.
final class Launch {
    let agent: AgentProcess
    let program: URL
    let port = FakeProgram.freePort()
    private(set) var states: [AgentProcess.State] = []

    init(in scratch: URL) {
        program = FakeProgram.copy(in: scratch, as: AgentProcesses.executableName)
        let bundle = scratch.appendingPathComponent("Settings.app/Contents")
        try! FileManager.default.createDirectory(at: bundle, withIntermediateDirectories: true)
        let source = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("Info.plist")
        let plist = NSMutableDictionary(contentsOf: source)!
        plist["CitadelAgentBind"] = "127.0.0.1:\(port)"
        plist["CitadelAgentDataDirectoryName"] = "no-such-directory"
        try! plist.write(to: bundle.appendingPathComponent("Info.plist"))
        let settings = try! AgentSettings(bundle: Bundle(url: scratch.appendingPathComponent("Settings.app"))!)
        precondition(settings.bindPort == port)
        agent = AgentProcess(executable: program, settings: settings, log: try! LogFile(at: scratch.appendingPathComponent("log")))
        agent.onChange = { [unowned self] in states.append($0) }
    }

    /// The agent takes `seconds` from its start to opening its port.
    func opensAfter(_ seconds: Double) {
        try! String(seconds).write(to: program.appendingPathExtension("wait"), atomically: true, encoding: .utf8)
    }

    func stop() {
        var stopped = false
        agent.stop { stopped = true }
        wait(6) { stopped }
    }
}

func testAgentStart() {
    withScratch { scratch in
        let launch = Launch(in: scratch)
        launch.agent.start()
        check(launch.agent.noticeAccess == nil, "a starting agent has no notice stream yet")
        check(wait(10) { launch.agent.state == .running }, "the agent this app started runs once it has its port")
        check(launch.agent.noticeAccess?.agentAnswers() == true, "and its notice stream opens")
        launch.stop()
        check(launch.agent.noticeAccess == nil, "but not once it has stopped")
    }
    withScratch { scratch in
        let launch = Launch(in: scratch)
        launch.opensAfter(2)
        launch.agent.start()
        let other = FakeProgram.start(FakeProgram.copy(in: scratch, as: "Harbour.app/Contents/MacOS/harbour"), ["--hold", "both", "127.0.0.1:\(launch.port)"])
        wait(1.8)
        check(!launch.states.contains(.running) && launch.agent.noticeAccess == nil, "a port taken by another program while the agent starts is not the agent running")
        FakeProgram.stop(other)
        launch.stop()
    }
}
