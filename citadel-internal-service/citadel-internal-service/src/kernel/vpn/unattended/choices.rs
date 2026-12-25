//! The unattended roles' choices as the agent's own records: the client's as the settings a
//! window would save, the relay switch as the volunteer choice. Pure.

use citadel_internal_service_types::vpn::{
    VpnNetwork, VpnSendThrough, VpnServerChoice, VpnSettings,
};
use citadel_internal_service_types::VolunteerSettings;
use citadel_sdk::vpn::citadel_vpn::{OnAgentGone, SendThrough};

use super::super::startup::ClientRole;

/// The settings that ask the tunnel for `client`'s choices, through the exit `exit`.
pub(super) fn client_settings(client: &ClientRole, exit: u64) -> VpnSettings {
    VpnSettings {
        enabled: true,
        server: VpnServerChoice::Person { cid: exit },
        send_through: match &client.choices.send_through {
            SendThrough::All => VpnSendThrough::All,
            SendThrough::OnlyNetworks(networks) => VpnSendThrough::OnlyNetworks(
                networks
                    .iter()
                    .map(|net| VpnNetwork {
                        addr: net.addr(),
                        prefix: net.prefix(),
                    })
                    .collect(),
            ),
        },
        local_network: client.choices.local_network,
        block_when_dropped: client.choices.on_agent_gone == OnAgentGone::Hold,
        path: client.path,
        profile: client.profile,
    }
}

/// `stored` with VPN forwarding `on`. Forwarding needs Volunteer Mode, so turning it on turns
/// that on; turning it off leaves Volunteer Mode as it was.
pub(super) fn with_vpn_relay(stored: VolunteerSettings, on: bool) -> VolunteerSettings {
    let mut settings = stored;
    settings.mode.vpn_relay = on;
    settings.mode.enabled |= on;
    settings
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::kernel::vpn::tunnel::handle::{chosen_server, tunnel_choices};
    use citadel_internal_service_types::vpn::{VpnPath, VpnProfile};
    use citadel_sdk::vpn::citadel_vpn::{ClientChoices, IpNet};

    fn client(send_through: SendThrough, on_agent_gone: OnAgentGone) -> ClientRole {
        ClientRole {
            exit: "the-exit".into(),
            choices: ClientChoices {
                send_through,
                local_network: false,
                on_agent_gone,
                accept_overlap: false,
            },
            profile: VpnProfile::Balanced,
            path: VpnPath::Automatic,
            helper_socket: "/run/helper.sock".into(),
        }
    }

    #[test]
    fn the_tunnel_is_asked_for_exactly_the_files_choices_through_the_exit() {
        let routes = SendThrough::OnlyNetworks(vec![
            IpNet::new("192.0.2.7".parse().unwrap(), 32).unwrap(),
            IpNet::new("2001:db8::7".parse().unwrap(), 128).unwrap(),
        ]);
        for (send_through, gone) in [
            (routes, OnAgentGone::Restore),
            (SendThrough::All, OnAgentGone::Hold),
        ] {
            let client = client(send_through, gone);
            let settings = client_settings(&client, 42);
            assert_eq!(chosen_server(settings.server), Some(42));
            let (_, choices, block) = tunnel_choices(&settings).unwrap();
            assert_eq!(choices, client.choices);
            assert_eq!(block, gone == OnAgentGone::Hold);
        }
    }

    #[test]
    fn forwarding_on_turns_volunteering_on_and_off_leaves_it() {
        let on = with_vpn_relay(VolunteerSettings::UNCHOSEN, true);
        assert!(on.mode.enabled && on.mode.vpn_relay);
        let off = with_vpn_relay(on, false);
        assert!(off.mode.enabled && !off.mode.vpn_relay);
        let never = with_vpn_relay(VolunteerSettings::UNCHOSEN, false);
        assert_eq!(never, VolunteerSettings::UNCHOSEN);
    }
}
