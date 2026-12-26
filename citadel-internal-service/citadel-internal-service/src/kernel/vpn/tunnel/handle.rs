//! A session's running tunnel, and what its settings mean to the tunnel: the server, the asks,
//! the client's choices.

use citadel_internal_service_types::vpn::{
    VpnFailureReason, VpnOfferedServer, VpnProfile, VpnServerChoice, VpnServerSource, VpnSettings,
};
use citadel_sdk::vpn::citadel_vpn::{choose, Choice, ClientChoices, OnAgentGone, Want};
use tokio::sync::{mpsc, watch};

use super::ask::{Ask, TunnelStatus};

/// A tunnel the session runs. Dropping it ends the tunnel: the shell puts everything back.
pub(crate) struct TunnelHandle {
    /// The settings it was started with; others start another.
    pub(crate) settings: VpnSettings,
    asks: mpsc::UnboundedSender<Ask>,
    pub(crate) status: watch::Receiver<TunnelStatus>,
}

impl TunnelHandle {
    pub(crate) fn new(
        settings: VpnSettings,
        asks: mpsc::UnboundedSender<Ask>,
        status: watch::Receiver<TunnelStatus>,
    ) -> Self {
        Self {
            settings,
            asks,
            status,
        }
    }

    /// Whether this tunnel already does what `settings` ask. One that ended by itself does not:
    /// turning the VPN on with the same settings starts another.
    pub(crate) fn runs_on(&self, settings: &VpnSettings) -> bool {
        self.settings == *settings && self.status.borrow().server.is_some()
    }

    /// Whether the kill switch blocks the internet while this tunnel is down: its end lets go.
    pub(crate) fn is_blocking(&self) -> bool {
        use citadel_internal_service_types::vpn::VpnState;
        let down = matches!(
            self.status.borrow().state,
            VpnState::Reconnecting { .. } | VpnState::Blocked
        );
        self.settings.block_when_dropped && down
    }

    pub(crate) fn ask(&self, ask: Ask) {
        if self.asks.send(ask).is_err() {
            log::warn!(target: "citadel", "[VPN] the tunnel had ended: {ask:?} was not asked");
        }
    }
}

/// The server a choice names. `Automatic` names none until the workspace's list picks one.
pub(crate) fn chosen_server(choice: VpnServerChoice) -> Option<u64> {
    match choice {
        VpnServerChoice::WorkspaceServer { cid } | VpnServerChoice::Person { cid } => Some(cid),
        VpnServerChoice::Automatic => None,
    }
}

/// The server `Automatic` names: `citadel_vpn::choose` over the offered rows of the workspace's
/// verified list, in the admin's order. Nothing before the account agreed to the workspace, and
/// never a row added since it agreed (11, threat 3).
pub(crate) fn automatic_server(agreed: bool, offered: &[VpnOfferedServer]) -> Option<u64> {
    if !agreed {
        return None;
    }
    let candidates: Vec<Choice> = offered
        .iter()
        .filter(|row| row.source == VpnServerSource::Workspace)
        .enumerate()
        .map(|(admin_order, row)| Choice {
            cid: row.cid,
            from_workspace: true,
            admin_order,
            rtt_ms: None,
            new_since_agreed: row.new_since_agreed,
        })
        .collect();
    choose(&candidates, None, None, &[])
}

/// What `settings` ask of the tunnel: the want, the plan's choices and the kill switch.
/// Refused, never narrowed, when a chosen network is not one (the store's rule, `store::send_through`).
pub(crate) fn tunnel_choices(
    settings: &VpnSettings,
) -> Result<(Want, ClientChoices, bool), VpnFailureReason> {
    let send_through = crate::kernel::vpn::store::send_through(&settings.send_through)?;
    let on_agent_gone = if settings.block_when_dropped {
        OnAgentGone::Hold
    } else {
        OnAgentGone::Restore
    };
    let choices = ClientChoices {
        send_through,
        local_network: settings.local_network,
        on_agent_gone,
        accept_overlap: false,
    };
    Ok((Want::Everything, choices, settings.block_when_dropped))
}

#[cfg(unix)]
pub(crate) fn performance(profile: VpnProfile) -> citadel_sdk::vpn::os::Performance {
    use citadel_sdk::vpn::os::Performance;
    match profile {
        VpnProfile::Balanced => Performance::Balanced,
        VpnProfile::MaxThroughput => Performance::MaxThroughput,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use citadel_internal_service_types::vpn::{VpnNetwork, VpnSendThrough};
    use citadel_sdk::vpn::citadel_vpn::{IpNet, SendThrough};

    #[test]
    fn the_kill_switch_holds_the_rules_and_off_restores_them() {
        let on = VpnSettings::unchosen();
        assert!(on.block_when_dropped);
        let (_, choices, block) = tunnel_choices(&on).unwrap();
        assert_eq!((choices.on_agent_gone, block), (OnAgentGone::Hold, true));
        let off = VpnSettings {
            block_when_dropped: false,
            ..on
        };
        assert_eq!(
            tunnel_choices(&off).unwrap().1.on_agent_gone,
            OnAgentGone::Restore
        );
    }

    /// Control: compare the settings only, and "Try again" on a stopped tunnel does nothing.
    #[test]
    fn a_tunnel_that_ended_by_itself_does_not_count_as_running() {
        use citadel_internal_service_types::vpn::{VpnState, VpnStopReason};
        let settings = VpnSettings::unchosen();
        let handle = |state, server| {
            let (asks, _) = mpsc::unbounded_channel();
            let resolvers = Vec::new();
            let (_, status) = watch::channel(TunnelStatus {
                state,
                server,
                resolvers,
            });
            TunnelHandle::new(settings.clone(), asks, status)
        };
        assert!(handle(VpnState::Connected, Some(9)).runs_on(&settings));
        let stopped = VpnState::Stopped(VpnStopReason::WorkspaceAway);
        assert!(!handle(stopped, None).runs_on(&settings));
        assert!(!handle(stopped, None).is_blocking());
        assert!(handle(VpnState::Blocked, Some(9)).is_blocking());
        let other = VpnSettings {
            block_when_dropped: false,
            ..settings.clone()
        };
        assert!(!handle(VpnState::Connected, Some(9)).runs_on(&other));
    }

    #[test]
    fn chosen_networks_become_the_plans() {
        let split = VpnSettings {
            send_through: VpnSendThrough::OnlyNetworks(vec![VpnNetwork {
                addr: "10.1.0.0".parse().unwrap(),
                prefix: 16,
            }]),
            ..VpnSettings::unchosen()
        };
        let expected = vec![IpNet::new("10.1.0.0".parse().unwrap(), 16).unwrap()];
        assert_eq!(
            tunnel_choices(&split).unwrap().1.send_through,
            SendThrough::OnlyNetworks(expected)
        );
    }

    /// Control: drop the network that is not one (`.ok()`) and the tunnel starts sending through
    /// fewer networks than were chosen, or through none.
    #[test]
    fn a_chosen_network_that_is_not_one_refuses_the_tunnel_rather_than_shrinking_it() {
        let chosen = |networks: Vec<VpnNetwork>| VpnSettings {
            send_through: VpnSendThrough::OnlyNetworks(networks),
            ..VpnSettings::unchosen()
        };
        let good = VpnNetwork {
            addr: "10.1.0.0".parse().unwrap(),
            prefix: 16,
        };
        let host_bits = VpnNetwork {
            addr: "10.2.0.1".parse().unwrap(),
            prefix: 16,
        };
        for refused in [chosen(vec![good, host_bits]), chosen(vec![])] {
            assert_eq!(
                tunnel_choices(&refused).err(),
                Some(VpnFailureReason::BadNetwork)
            );
        }
    }

    #[test]
    fn only_a_named_server_starts_a_tunnel() {
        assert_eq!(chosen_server(VpnServerChoice::Person { cid: 9 }), Some(9));
        assert_eq!(
            chosen_server(VpnServerChoice::WorkspaceServer { cid: 5 }),
            Some(5)
        );
        assert_eq!(chosen_server(VpnServerChoice::Automatic), None);
    }

    fn row(cid: u64, new_since_agreed: bool) -> VpnOfferedServer {
        use citadel_internal_service_types::vpn::VpnRecords;
        VpnOfferedServer {
            cid,
            label: format!("server {cid}"),
            region: None,
            source: VpnServerSource::Workspace,
            records: VpnRecords::Counts,
            online: true,
            agreed: false,
            new_since_agreed,
        }
    }

    #[test]
    fn automatic_takes_the_admins_first_agreed_row_and_never_a_new_one() {
        let rows = [row(7, true), row(5, false), row(6, false)];
        assert_eq!(automatic_server(true, &rows), Some(5));
        assert_eq!(automatic_server(true, &[row(7, true)]), None);
        assert_eq!(automatic_server(true, &[]), None);
    }

    #[test]
    fn automatic_picks_nothing_before_the_workspace_was_agreed_to() {
        assert_eq!(automatic_server(false, &[row(5, false)]), None);
    }
}
