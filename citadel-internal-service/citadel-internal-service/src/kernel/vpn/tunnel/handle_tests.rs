use super::*;
use citadel_internal_service_types::vpn::{VpnNetwork, VpnSendThrough};
use citadel_sdk::vpn::citadel_vpn::{IpNet, SendThrough};

#[test]
fn the_kill_switch_holds_the_rules_and_off_restores_them() {
    let on = VpnSettings::unchosen();
    assert!(on.block_when_dropped);
    let asked = asked_of(&on).unwrap();
    assert_eq!(asked.choices.on_agent_gone, OnAgentGone::Hold);
    assert!(asked.block_when_dropped);
    let off = VpnSettings {
        block_when_dropped: false,
        ..on
    };
    assert_eq!(
        asked_of(&off).unwrap().choices.on_agent_gone,
        OnAgentGone::Restore
    );
}

#[test]
fn a_tunnel_that_ended_by_itself_does_not_count_as_running_and_its_block_holds_the_helper() {
    use citadel_internal_service_types::vpn::{VpnState, VpnStopReason};
    let settings = VpnSettings::unchosen();
    let handle = |state, server, blocking| {
        let (asks, _) = mpsc::unbounded_channel();
        let (_, status) = watch::channel(TunnelStatus {
            state,
            server,
            resolvers: Vec::new(),
            live: None,
            blocking,
            kept: None,
        });
        TunnelHandle::new(settings.clone(), asks, status, Carriers::default())
    };
    let up = handle(VpnState::Connected, Some(9), Some(false));
    assert!(up.runs_on(&settings) && up.holds_the_helper());
    let other = VpnSettings {
        block_when_dropped: false,
        ..settings.clone()
    };
    assert!(!up.runs_on(&other));
    let stopped = VpnState::Stopped(VpnStopReason::NotForYou);
    let blocking = handle(stopped, None, Some(true));
    assert!(!blocking.runs_on(&settings) && blocking.holds_the_helper());
    assert!(!handle(stopped, None, Some(false)).holds_the_helper());
    let turning_off = VpnState::TurningOff { because: None };
    assert!(handle(turning_off, None, Some(false)).holds_the_helper());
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
        asked_of(&split).unwrap().choices.send_through,
        SendThrough::OnlyNetworks(expected)
    );
}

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
        assert_eq!(asked_of(&refused).err(), Some(VpnFailureReason::BadNetwork));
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
        states: citadel_internal_service_types::vpn::VpnRecordsStated {
            on: false,
            days: 30,
        },
        records_due: None,
        identity: None,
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

#[test]
fn automatic_never_picks_a_server_whose_records_were_not_agreed_to() {
    let due = VpnOfferedServer {
        records_due: Some(30),
        ..row(5, false)
    };
    assert_eq!(
        automatic_server(true, &[due.clone(), row(6, false)]),
        Some(6)
    );
    assert_eq!(automatic_server(true, &[due]), None);
}
