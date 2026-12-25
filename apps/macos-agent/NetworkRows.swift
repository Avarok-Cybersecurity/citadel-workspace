import SwiftUI

/// Live traffic, above the switch: this Mac's own up and down, then what it relays for others.
/// Monospaced, and every figure ten characters wide (NetworkRate.format), so nothing shifts as the
/// numbers change. With Volunteer Mode off the relay figures read "—" rather than disappearing:
/// the row keeps its shape when the switch is flipped, and the switch below says why.
struct NetworkUsageRow: View {
    let row: NetworkRow

    var body: some View {
        let relaying = row.volunteering
        HStack(spacing: 0) {
            Figures(label: "You", up: row.rates.personalUp, down: row.rates.personalDown)
            Spacer(minLength: 8)
            Figures(label: "Relay", up: relaying ? row.rates.relayUp : nil, down: relaying ? row.rates.relayDown : nil)
                .opacity(relaying ? 1 : 0.6)
        }
        .padding(.horizontal, PanelMetrics.padding)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("network-usage")
    }
}

private struct Figures: View {
    let label: String
    let up: Double?
    let down: Double?

    var body: some View {
        HStack(spacing: 4) {
            Text(label).foregroundColor(.panelSecondary)
            Text("↑" + NetworkRate.format(up)).foregroundColor(.panelText)
            Text("↓" + NetworkRate.format(down)).foregroundColor(.panelText)
        }
        .font(.system(size: 11, design: .monospaced))
        .lineLimit(1)
        .fixedSize()
        .accessibilityLabel("\(label): up \(spoken(up)), down \(spoken(down))")
    }

    private func spoken(_ bps: Double?) -> String {
        bps == nil ? "unknown" : NetworkRate.format(bps).trimmingCharacters(in: .whitespaces)
    }
}

/// The panel's bottom-left corner: Volunteer Mode, named "Network". It shows what the agent says
/// and changes it only through the agent (NoticeSetVolunteering), which changes each signed-in
/// account's own stored choice as Settings, Volunteer does in the workspace.
struct NetworkSwitchRow: View {
    let row: NetworkRow
    let perform: (PanelAction) -> Void

    var body: some View {
        HStack(spacing: 8) {
            Toggle("Network", isOn: NetworkSwitchRow.binding(row, perform))
                .toggleStyle(.switch)
                .controlSize(.small)
                .tint(.panelConnected)
                .foregroundColor(.panelText)
                .font(.system(size: 13))
                .disabled(row.signedIn == 0)
                .help(help)
                .accessibilityLabel("Network: Volunteer Mode")
                .accessibilityHint(help)
                .accessibilityIdentifier("network-switch")
            Spacer()
        }
        .padding(.horizontal, PanelMetrics.padding)
    }

    /// Reads the agent's state; a flip asks the agent, whose answer then moves the switch.
    static func binding(_ row: NetworkRow, _ perform: @escaping (PanelAction) -> Void) -> Binding<Bool> {
        Binding(get: { row.volunteering }, set: { perform(.setVolunteering($0)) })
    }

    private var help: String {
        row.signedIn == 0
            ? "Sign in to an account to volunteer."
            : "Volunteer Mode: relay end-to-end encrypted traffic for workspace members who cannot reach each other directly."
    }
}
