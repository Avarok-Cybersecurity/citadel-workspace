import Foundation
import SwiftUI

/// The VPN's cell: the agent's answer read, a click answered with a reason said until something
/// changes, and the switch asking the agent.
func testVpn() {
    let reply: [String: Any] = ["cid": 0, "request_id": NSNull(), "available": true, "on": false, "can_switch": true,
                                "line": "Off", "account": NSNull(), "refused": NSNull(), "action": NSNull()]
    func answer(_ changes: [String: Any]) -> VpnSaid? { VpnSaid(reply.merging(changes) { $1 }) }
    let off = VpnSaid(on: false, canSwitch: true, line: "Off")
    check(answer([:]) == off, "the agent's answer is read")
    check(answer(["available": false]) == nil, "an agent without a VPN has no switch")
    check(VpnSaid(["on": true]) == nil, "a malformed answer is no switch")

    let refused = answer(["refused": "Nobody offers you a VPN server right now", "action": "OpenWorkspaces"])!
    let clicked = VpnRow.after(VpnRow.after(nil, off), refused)
    check(clicked.line == refused.refused && clicked.help == .openWorkspaces, "a click that did nothing says why: \(clicked.line)")
    let asked = VpnRow.after(clicked, off)
    check(asked.line == clicked.line && asked.help == .openWorkspaces, "the next reading does not wipe the reason away")
    let connecting = VpnSaid(on: true, canSwitch: true, line: "Connecting")
    check(VpnRow.after(asked, connecting).line == "Connecting", "once it stands otherwise, that is said")
    check(asked.settled.line == "Off", "a panel that closed forgets the click")

    let through = answer(["on": true, "line": "On, through Frankfurt", "account": "anna"])!
    check(VpnRow.after(nil, through).line == "On, through Frankfurt (anna)", "with several accounts it says whose")

    var did: [PanelAction] = []
    let binding = VpnCell.binding(VpnRow.after(nil, off)) { did.append($0) }
    check(binding.wrappedValue == false, "the switch reads the agent's state")
    binding.wrappedValue = true
    if case .setVpn(true)? = did.first { check(true, "flipping it asks for the VPN") } else { fail("the flip asked \(did)") }
    if case .allowVpnSupport = VpnCell.action(for: .allowSupport) { check(true, "a missing permission is asked for") } else { fail("no way to the permission") }

    let model = PanelModel()
    model.network = NetworkRow(rates: NetworkRow.unknown, signedIn: 1, volunteering: 0)
    let without = model.preferredHeight
    model.vpn = VpnRow.after(nil, off)
    let cell = NSHostingView(rootView: VpnCell(row: clicked, perform: { _ in }).frame(width: (PanelMetrics.width - 3 * PanelMetrics.padding) / 2))
    let room = PanelMetrics.switches(vpn: true)
    check(model.preferredHeight == without + room - PanelMetrics.volunteer && cell.fittingSize.height <= room,
          "the panel makes room for a reason on two lines and its button: \(cell.fittingSize.height) of \(room)")
}
