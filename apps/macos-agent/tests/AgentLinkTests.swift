import Foundation

/// The menu bar's link: only the agent's exact `<port>.<hash>` is used, and it becomes the fragment.
func testAgentLink() {
    let hash = "0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f0"
    check(AgentLink.parse("12345.\(hash)\n") == "12345.\(hash)", "the agent's link is read as written")
    for bad in ["", hash, "0.\(hash)", "65536.\(hash)", "12a45.\(hash)", "12345.\(hash.uppercased())",
                "12345.\(hash.dropFirst())", "12345.\(hash)0", "12345.\(hash)#x", "12345.\(hash)&open=x", "1.2.\(hash)"] {
        check(AgentLink.parse(bad) == nil, "a malformed link is refused: \(bad)")
    }
    let site = URL(string: "https://work.avarok.net")!
    check(AgentLink.adding("12345.\(hash)", to: site).absoluteString == "https://work.avarok.net#wt=12345.\(hash)", "the link becomes the fragment")
    let account = URL(string: "https://work.avarok.net?account=alice")!
    check(AgentLink.adding("12345.\(hash)", to: account).absoluteString == "https://work.avarok.net?account=alice#wt=12345.\(hash)", "the query is kept")
    check(AgentLink.adding(nil, to: site) == site, "without a link the site opens as before")
    check(AgentLink.nativeURL(port: 22345).absoluteString == "ws://127.0.0.1:22345/", "this app's clients use the native path on loopback")

    let dir = FileManager.default.temporaryDirectory.appendingPathComponent("agent-link-\(getpid())", isDirectory: true)
    try? FileManager.default.removeItem(at: dir)
    check(AgentLink.read(dataDirectory: dir) == nil, "no file is no link")
    try? FileManager.default.createDirectory(at: AgentLink.file(in: dir).deletingLastPathComponent(), withIntermediateDirectories: true)
    try? "22345.\(hash)\n".write(to: AgentLink.file(in: dir), atomically: true, encoding: .utf8)
    check(AgentLink.read(dataDirectory: dir) == "22345.\(hash)", "the agent's file is read")
    try? FileManager.default.removeItem(at: dir)
}
