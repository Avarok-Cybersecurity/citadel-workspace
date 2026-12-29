import Foundation

/// What the agent says of the VPN (agent kernel/vpn/tray): it picks the account and the server,
/// and words the state, so this app only shows it.
struct VpnSaid: Equatable {
    enum Help: String { case openWorkspaces = "OpenWorkspaces", allowSupport = "AllowSupport" }

    let on: Bool
    let canSwitch: Bool
    let line: String
    /// Whose VPN it is, where more than one account is signed in.
    let account: String?
    /// Why the click this answers did nothing.
    let refused: String?
    let help: Help?

    init(on: Bool, canSwitch: Bool, line: String, account: String? = nil, refused: String? = nil, help: Help? = nil) {
        self.on = on
        self.canSwitch = canSwitch
        self.line = line
        self.account = account
        self.refused = refused
        self.help = help
    }

    /// From the agent's reply; nil for anything malformed, and for an agent without a VPN.
    init?(_ body: [String: Any]) {
        guard body["available"] as? Bool == true, let on = body["on"] as? Bool,
              let canSwitch = body["can_switch"] as? Bool, let line = body["line"] as? String else { return nil }
        self.init(on: on, canSwitch: canSwitch, line: line, account: body["account"] as? String,
                  refused: body["refused"] as? String, help: (body["action"] as? String).flatMap(Help.init))
    }
}

/// The VPN's cell in the panel's foot: how it stands, and what became of the last click.
struct VpnRow: Equatable {
    private(set) var said: VpnSaid
    /// A click that did nothing: said until the VPN stands otherwise or the panel closes.
    private(set) var refusal: VpnSaid?

    /// `before` with the agent's newest answer.
    static func after(_ before: VpnRow?, _ said: VpnSaid) -> VpnRow {
        if said.refused != nil { return VpnRow(said: said, refusal: said) }
        let same = before?.said.on == said.on && before?.said.line == said.line
        return VpnRow(said: said, refusal: same ? before?.refusal : nil)
    }

    /// Without what the last click was answered.
    var settled: VpnRow { VpnRow(said: said, refusal: nil) }

    var line: String { refusal?.refused ?? said.account.map { "\(said.line) (\($0))" } ?? said.line }
    var help: VpnSaid.Help? { refusal == nil ? said.help : refusal?.help }
}

extension NoticeClient {
    func askVpn() { sendWithToken("NoticeVpn", [:]) }

    /// The VPN switch; the agent answers with how it stands then, through `onVpn`.
    func setVpn(_ on: Bool) { sendWithToken("NoticeSetVpn", ["enabled": on]) }
}
