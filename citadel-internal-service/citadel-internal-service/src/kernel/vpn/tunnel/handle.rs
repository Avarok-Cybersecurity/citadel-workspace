//! A session's running tunnel, and what its settings mean to the tunnel: the server, the asks,
//! the client's choices.

use citadel_internal_service_types::vpn::{
    VpnProfile, VpnSendThrough, VpnServerChoice, VpnSettings,
};
use citadel_sdk::vpn::citadel_vpn::{ClientChoices, IpNet, OnAgentGone, SendThrough, Want};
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

/// What `settings` ask of the tunnel: the want, the plan's choices and the kill switch.
pub(crate) fn tunnel_choices(settings: &VpnSettings) -> (Want, ClientChoices, bool) {
    let send_through = match &settings.send_through {
        VpnSendThrough::All => SendThrough::All,
        VpnSendThrough::OnlyNetworks(networks) => SendThrough::OnlyNetworks(
            networks
                .iter()
                .filter_map(|net| IpNet::new(net.addr, net.prefix).ok())
                .collect(),
        ),
    };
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
    (Want::Everything, choices, settings.block_when_dropped)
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
    use citadel_internal_service_types::vpn::VpnNetwork;

    #[test]
    fn the_kill_switch_holds_the_rules_and_off_restores_them() {
        let on = VpnSettings::unchosen();
        assert!(on.block_when_dropped);
        let (_, choices, block) = tunnel_choices(&on);
        assert_eq!((choices.on_agent_gone, block), (OnAgentGone::Hold, true));
        let off = VpnSettings {
            block_when_dropped: false,
            ..on
        };
        assert_eq!(tunnel_choices(&off).1.on_agent_gone, OnAgentGone::Restore);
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
            tunnel_choices(&split).1.send_through,
            SendThrough::OnlyNetworks(expected)
        );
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
}
