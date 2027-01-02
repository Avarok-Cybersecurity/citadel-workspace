import SwiftUI

/// The VPN switch, right of Volunteer. It shows what the agent says and changes it only through
/// the agent (NoticeSetVpn), which changes the account's own setting as Settings, VPN does.
struct VpnCell: View {
    let row: VpnRow
    let perform: (PanelAction) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 8) {
                Text("VPN").font(.system(size: 13, weight: .medium)).foregroundColor(.panelText)
                Spacer(minLength: 4)
                Toggle("VPN", isOn: VpnCell.binding(row, perform))
                    .labelsHidden()
                    .toggleStyle(.switch)
                    .controlSize(.small)
                    .tint(.panelConnected)
                    .disabled(!row.said.canSwitch)
                    .help(row.line)
                    .accessibilityLabel("VPN")
                    .accessibilityHint(row.line)
                    .accessibilityIdentifier("vpn-switch")
                    .panelTarget { if row.said.canSwitch { perform(.setVpn(!row.said.on)) } }
            }
            Text(row.line)
                .font(.system(size: 11))
                .foregroundColor(.panelSecondary)
                .lineLimit(2)
                .fixedSize(horizontal: false, vertical: true)
            if let help = row.help {
                Button(VpnCell.name(of: help)) { perform(VpnCell.action(for: help)) }
                    .buttonStyle(.plain)
                    .font(.system(size: 11, weight: .medium))
                    .foregroundColor(.panelAccent)
                    .padding(.top, 2)
                    .accessibilityIdentifier("vpn-help")
            }
        }
    }

    static func name(of help: VpnSaid.Help) -> String {
        switch help {
        case .openWorkspaces: return "Open Citadel"
        case .allowSupport: return "Allow VPN support"
        }
    }

    static func action(for help: VpnSaid.Help) -> PanelAction {
        switch help {
        case .openWorkspaces: return .openWorkspace
        case .allowSupport: return .allowVpnSupport
        }
    }

    /// Reads the agent's state; a flip asks the agent, whose answer then moves the switch.
    static func binding(_ row: VpnRow, _ perform: @escaping (PanelAction) -> Void) -> Binding<Bool> {
        Binding(get: { row.said.on }, set: { perform(.setVpn($0)) })
    }
}

extension View {
    /// A small control's surroundings, 44 points each way, act as the control does.
    func panelTarget(_ act: @escaping () -> Void) -> some View {
        frame(minWidth: PanelMetrics.target, minHeight: PanelMetrics.target)
            .contentShape(Rectangle())
            .onTapGesture(perform: act)
    }
}
