import SwiftUI

/// The panel's foot: what Citadel sends and receives on this Mac, then the Volunteer switch. The
/// figures are every kind of Citadel traffic, so they sit across the panel, above the switch.
struct NetworkFoot: View {
    let row: NetworkRow
    let vpn: VpnRow?
    let perform: (PanelAction) -> Void

    var body: some View {
        let relaying = row.volunteering > 0
        VStack(spacing: 0) {
            VStack(spacing: 5) {
                Figures(label: "All your Citadel traffic", up: row.rates.personalUp, down: row.rates.personalDown)
                Figures(label: "Relayed for others", up: relaying ? row.rates.relayUp : nil, down: relaying ? row.rates.relayDown : nil)
            }
            .padding(.horizontal, PanelMetrics.padding)
            .frame(height: PanelMetrics.usage)
            Hairline()
            HStack(alignment: vpn == nil ? .center : .top, spacing: PanelMetrics.padding) {
                VolunteerCell(row: row, wraps: vpn != nil, perform: perform).frame(maxWidth: .infinity)
                if let vpn { VpnCell(row: vpn, perform: perform).frame(maxWidth: .infinity) }
            }
            .padding(.horizontal, PanelMetrics.padding)
            .frame(height: PanelMetrics.switches(vpn: vpn != nil), alignment: vpn == nil ? .center : .top)
        }
    }
}

/// A label, then up and down. Each figure starts at a fixed place, its arrow against its number
/// and the slack after it, so nothing moves as the numbers change and the rows line up; the widest
/// figure ends exactly at the panel's right margin. With Volunteer off the relay figures read "—".
private struct Figures: View {
    let label: String
    let up: Double?
    let down: Double?

    var body: some View {
        HStack(spacing: 0) {
            Text(label).font(.system(size: 11)).foregroundColor(.panelSecondary)
            Spacer(minLength: 0)
            HStack(spacing: 12) {
                Text("↑ " + NetworkRate.format(up))
                Text("↓ " + NetworkRate.format(down))
            }
            .font(.system(size: 11, design: .monospaced))
            .foregroundColor(.panelText)
        }
        .lineLimit(1)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(label): up \(spoken(up)), down \(spoken(down))")
    }

    private func spoken(_ rate: Double?) -> String {
        rate == nil ? "unknown" : NetworkRate.format(rate).trimmingCharacters(in: .whitespaces)
    }
}

/// Volunteer Mode for every signed-in account. It shows what the agent says and changes it only
/// through the agent (NoticeSetVolunteering), which changes each account's own stored choice as
/// Settings, Volunteer does in the workspace.
struct VolunteerCell: View {
    let row: NetworkRow
    /// Beside the VPN's cell: the words go below the switch, on two lines if they must.
    var wraps = false
    let perform: (PanelAction) -> Void

    var body: some View {
        if wraps {
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 8) { title; Spacer(minLength: 4); toggle }
                words.lineLimit(2).fixedSize(horizontal: false, vertical: true)
            }
        } else {
            HStack(spacing: 8) {
                VStack(alignment: .leading, spacing: 3) { title; words }.lineLimit(1)
                Spacer(minLength: 4)
                toggle
            }
        }
    }

    private var title: some View { Text("Volunteer").font(.system(size: 13, weight: .medium)).foregroundColor(.panelText) }
    private var words: some View { Text(line).font(.system(size: 11)).foregroundColor(.panelSecondary) }

    private var toggle: some View {
        Toggle("Volunteer", isOn: VolunteerCell.binding(row, perform))
            .labelsHidden()
            .toggleStyle(.switch)
            .controlSize(.small)
            .tint(.panelConnected)
            .disabled(row.signedIn == 0)
            .help(help)
            .accessibilityLabel("Volunteer")
            .accessibilityHint(help)
            .accessibilityIdentifier("volunteer-switch")
            .panelTarget { if row.signedIn > 0 { perform(.setVolunteering(row.volunteering == 0)) } }
    }

    var line: String {
        if row.signedIn == 0 { return "Sign in to relay for your workspace" }
        if row.volunteering > 0, row.volunteering < row.signedIn { return "On for \(row.volunteering) of \(row.signedIn) accounts" }
        if row.volunteering == 0 { return "Off" }
        let carrying = (row.rates.relayUp ?? 0) > 0 || (row.rates.relayDown ?? 0) > 0
        return carrying ? "Carrying traffic for others" : "Ready to carry traffic for others"
    }

    /// Reads the agent's state; a flip asks the agent, whose answer then moves the switch.
    static func binding(_ row: NetworkRow, _ perform: @escaping (PanelAction) -> Void) -> Binding<Bool> {
        Binding(get: { row.volunteering > 0 }, set: { perform(.setVolunteering($0)) })
    }

    private var help: String {
        row.signedIn == 0
            ? "Sign in to an account to volunteer."
            : "Relays end-to-end encrypted traffic for workspace members who cannot reach each other directly. Your own connection is not affected."
    }
}
