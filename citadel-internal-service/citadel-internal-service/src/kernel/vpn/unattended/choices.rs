//! The unattended roles' choices as the agent's own records: the client's as the settings a
//! window would save, the relay switch as the volunteer choice. And what is
//! logged where the person's turn-off goes before the file. Pure.

use citadel_internal_service_types::vpn::{
    VpnNetwork, VpnSendThrough, VpnServerChoice, VpnSettings,
};
use citadel_internal_service_types::VolunteerSettings;
use citadel_sdk::vpn::citadel_vpn::{OnAgentGone, SendThrough};

use super::super::consents::Consents;
use super::super::ended::turned_off;
use super::super::own_choice::included;
use super::super::startup::{ClientRole, Startup};
use super::super::KeyDoubt;
use citadel_sdk::types::user::username_to_cid;
use citadel_vpn_helper_client::wire::Ended;
use citadel_vpn_helper_client::{TURN_VPN_OFF, TURN_VPN_ON};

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
        include_citadel: Some(client.include_citadel),
    }
}

/// `saved` as `client` says it: its choice, and the most days the exit may keep.
pub(super) fn client_records(saved: Consents, client: &ClientRole, exit: u64) -> Consents {
    let records = saved.records.choose(client.records);
    Consents {
        records: records.agree(exit, client.records_days_agreed),
        ..saved
    }
}

/// The account `startup` has a VPN on for, and whether Citadel's own traffic goes through it.
pub(in crate::kernel::vpn) fn asks_for(startup: &Startup) -> Option<(u64, bool)> {
    let client = startup.client.as_ref()?;
    let cid = username_to_cid(&startup.account.username);
    // The exit's number is not known yet, and says nothing of this.
    let settings = client_settings(client, 0);
    included(&settings).map(|include| (cid, include))
}

/// `stored` with VPN forwarding `on`. Forwarding needs Volunteer Mode, so turning it on turns
/// that on; turning it off leaves Volunteer Mode as it was.
pub(super) fn with_vpn_relay(stored: VolunteerSettings, on: bool) -> VolunteerSettings {
    let mut settings = stored;
    settings.mode.vpn_relay = on;
    settings.mode.enabled |= on;
    settings
}

/// Whether the start-up file's tunnel is asked for, and what is logged of another server key.
#[derive(Debug, PartialEq, Eq)]
pub(super) struct Asks {
    pub(super) starts: bool,
    pub(super) line: Option<&'static str>,
}

const ANOTHER_KEY: &str = "[VPN] unattended: the workspace's server presented another key than \
    the known one: no tunnel is made until the known key is back and this agent is restarted";
const KNOWN_KEY_WAITS: &str = "[VPN] unattended: the workspace's known key is back: the tunnel is \
    made once this agent is restarted";
const KNOWN_KEY_BACK: &str =
    "[VPN] unattended: the workspace's known key is back after a restart: \
    the tunnel is made again";
const KEY_UNREAD: &str =
    "[VPN] unattended: whether the workspace changed its key is unreadable: no \
    tunnel is made";

/// `doubt`: of the server that answers now. `changed_before`: another key was presented since the
/// tunnel last ran. `first`: this agent's first sign-in, as whoever runs the machine restarted it.
pub(super) fn after_key_change<E>(
    doubt: Option<KeyDoubt>,
    changed_before: Result<bool, E>,
    first: bool,
) -> Asks {
    let (starts, line) = match (doubt, changed_before) {
        (Some(KeyDoubt::Another), _) => (false, Some(ANOTHER_KEY)),
        (_, Err(_)) => (false, Some(KEY_UNREAD)),
        // The tunnel itself waits for a server that is confirmed.
        (_, Ok(false)) => (true, None),
        (None, Ok(true)) if first => (true, Some(KNOWN_KEY_BACK)),
        (None, Ok(true)) => (false, Some(KNOWN_KEY_WAITS)),
        (Some(KeyDoubt::NotNamed | KeyDoubt::Unreadable), Ok(true)) => (false, Some(ANOTHER_KEY)),
    };
    Asks { starts, line }
}

/// The line for a start whose file asks for the kill switch: with nobody at the machine it has no
/// end that anyone here would bring about.
pub(super) fn may_stay_blocked(client: Option<&ClientRole>) -> Option<String> {
    let choices = &client?.choices;
    let what = match choices.send_through {
        SendThrough::All => "this machine's internet",
        SendThrough::OnlyNetworks(_) => "traffic for the file's networks",
    };
    (choices.on_agent_gone == OnAgentGone::Hold).then(|| {
        format!(
            "[VPN] unattended: if the VPN drops, {what} stays blocked until the VPN is back or \
             somebody runs `{TURN_VPN_OFF}` on this machine, however long that takes"
        )
    })
}

/// Whether an account's loop says that traffic goes out without the VPN. A tunnel says for itself
/// what becomes of its block, and one an earlier run left holds with no tunnel here.
pub(super) fn goes_unprotected(has_a_tunnel: bool, blocks: Result<bool, impl Sized>) -> bool {
    !has_a_tunnel && !matches!(blocks, Ok(true))
}

/// The line for a start whose file asks for VPN that the person turned off, by what the helper says
/// `ended` last: the turn-off wins, and only the command it names ends it.
pub(super) fn stays_off(asks_for_vpn: bool, ended: Option<Ended>) -> Option<String> {
    (asks_for_vpn && turned_off(ended)).then(|| {
        format!(
            "[VPN] unattended: VPN stays off: it was turned off with `{TURN_VPN_OFF}`. The start-up \
             file asks for it on; turn it on again with `{TURN_VPN_ON}`"
        )
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::kernel::vpn::tunnel::handle::{asked_of, chosen_server};
    use citadel_internal_service_types::vpn::{VpnPath, VpnProfile, VpnRecordsChoice};
    use citadel_sdk::vpn::citadel_vpn::{ClientChoices, IpNet, RecordsOffer};

    fn client(send_through: SendThrough, on_agent_gone: OnAgentGone) -> ClientRole {
        ClientRole {
            exit: "the-exit".into(),
            choices: ClientChoices {
                send_through,
                local_network: false,
                on_agent_gone,
                accept_overlap: false,
            },
            include_citadel: true,
            records: VpnRecordsChoice::ServerSetting,
            records_days_agreed: 7,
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
            let asked = asked_of(&settings).unwrap();
            assert_eq!(asked.choices, client.choices);
            assert_eq!(asked.block_when_dropped, gone == OnAgentGone::Hold);
            assert_eq!(settings.include_citadel, Some(true));
        }
    }

    #[test]
    fn what_the_file_lets_the_exit_keep_is_what_the_account_lets_it() {
        let mine = |days| {
            let client = ClientRole {
                records_days_agreed: days,
                ..client(SendThrough::All, OnAgentGone::Hold)
            };
            client_records(Consents::default(), &client, 42).records
        };
        let states = |days| RecordsOffer { on: true, days };
        assert_eq!(mine(7).due(42, states(7)), None);
        assert_eq!(mine(7).due(42, states(8)), Some(8));
        assert_eq!(mine(0).due(42, states(1)), Some(1));
    }

    #[test]
    fn only_the_kill_switch_may_block_until_somebody_comes_and_the_line_says_how_to_end_it() {
        let line = |gone| may_stay_blocked(Some(&client(SendThrough::All, gone)));
        let said = line(OnAgentGone::Hold).unwrap();
        assert!(said.contains("until the VPN is back") && said.contains(TURN_VPN_OFF));
        assert!(said.contains("this machine's internet stays blocked"));
        let net = IpNet::new("10.0.0.0".parse().unwrap(), 8).unwrap();
        let some = client(SendThrough::OnlyNetworks(vec![net]), OnAgentGone::Hold);
        let said = may_stay_blocked(Some(&some)).unwrap();
        assert!(said.contains("traffic for the file's networks stays blocked"));
        assert_eq!(line(OnAgentGone::Restore), None);
        assert_eq!(may_stay_blocked(None), None);
    }

    #[test]
    fn a_machine_an_earlier_runs_block_holds_is_not_said_to_go_unprotected() {
        let blocks = |blocks| goes_unprotected(false, Ok::<_, ()>(blocks));
        assert!(!blocks(true) && blocks(false));
        assert!(
            goes_unprotected(false, Err(())),
            "nobody can say it is safe"
        );
        assert!(!goes_unprotected(true, Ok::<_, ()>(false)));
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

    #[test]
    fn after_another_key_it_takes_a_restart_and_the_known_key() {
        let asks = |doubt, changed, first| {
            let asks = after_key_change(doubt, Ok::<_, ()>(changed), first);
            (asks.starts, asks.line)
        };
        let another = Some(KeyDoubt::Another);
        assert_eq!(asks(None, false, true), (true, None));
        assert_eq!(asks(another, false, false), (false, Some(ANOTHER_KEY)));
        assert_eq!(asks(another, true, true), (false, Some(ANOTHER_KEY)));
        assert_eq!(asks(None, true, false), (false, Some(KNOWN_KEY_WAITS)));
        assert_eq!(asks(None, true, true), (true, Some(KNOWN_KEY_BACK)));
        let not_named = Some(KeyDoubt::NotNamed);
        assert_eq!(asks(not_named, true, true), (false, Some(ANOTHER_KEY)));
        assert_eq!(asks(not_named, false, true), (true, None), "it waits");
        assert!(!after_key_change(None, Err(()), true).starts);
    }

    #[test]
    fn a_start_whose_file_asks_for_vpn_names_the_turn_off_and_the_way_back() {
        use citadel_vpn_helper_client::wire::Why;
        let ended = |why| {
            Some(Ended {
                tunnel: 1,
                why,
                secs_ago: 5,
                on_disk: true,
            })
        };
        let line = stays_off(true, ended(Why::TurnedOff)).unwrap();
        assert!(line.contains(TURN_VPN_OFF) && line.contains(TURN_VPN_ON));
        assert_eq!(stays_off(false, ended(Why::TurnedOff)), None);
        assert_eq!(stays_off(true, ended(Why::AgentSilent)), None);
        assert_eq!(stays_off(true, None), None);
    }
}
