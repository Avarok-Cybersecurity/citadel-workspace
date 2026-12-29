//! The parser against the three files deploy/turn's renderer writes (its own test keeps them equal
//! to what it renders), and each refusal against one changed line of them.

use super::*;
use citadel_internal_service_types::vpn::{VpnPath, VpnProfile};
use citadel_sdk::prelude::volunteer_relay::Bound;
use citadel_sdk::vpn::citadel_vpn::{IpNet, MasqueradePorts, OnAgentGone, SendThrough};
use citadel_sdk::vpn::os::{Offload, Performance};

const EXIT: &str = include_str!("../../../../../../deploy/turn/test/vpn-proof-startup-exit.toml");
const CLIENT: &str =
    include_str!("../../../../../../deploy/turn/test/vpn-proof-startup-client.toml");
const EXIT_WORKSPACE: &str =
    include_str!("../../../../../../deploy/turn/test/vpn-proof-startup-exit-workspace.toml");

fn net(text: &str) -> IpNet {
    let (addr, prefix) = text.split_once('/').unwrap();
    IpNet::new(addr.parse().unwrap(), prefix.parse().unwrap()).unwrap()
}

fn swapped(text: &str, from: &str, to: &str) -> String {
    assert_eq!(text.matches(from).count(), 1, "{from}");
    text.replace(from, to)
}

#[test]
fn the_exit_the_renderer_writes_is_read_whole() {
    let startup = parse(EXIT).unwrap();
    assert_eq!(startup.account.username, "vpnproof-turn1");
    assert_eq!(
        startup.peers,
        Peers::Named(vec!["vpnproof-turn2".to_string()])
    );
    assert_eq!(startup.vpn_relay, None);
    assert_eq!(startup.client, None);
    let exit = startup.exit.expect("an exit");
    assert_eq!(
        (exit.device.as_str(), exit.uplink.as_str()),
        ("cvpnproof0", "ens3")
    );
    assert_eq!(exit.rules.v4_pool, Some(net("10.77.0.0/24")));
    assert_eq!(exit.rules.v6_prefix, Some(net("fd43:7661:7072::/64")));
    assert_eq!(
        exit.rules.masquerade_ports,
        MasqueradePorts::Range {
            first: 10000,
            last: 48999
        }
    );
    assert_eq!(exit.limit.total, Bound::AtMost(300_000));
    assert_eq!(exit.limit.per_peer, Bound::Unlimited);
    assert_eq!(exit.profile, Performance::Balanced);
    assert_eq!(exit.offload, Offload::Off);
}

#[test]
fn the_client_the_renderer_writes_is_read_whole() {
    let startup = parse(CLIENT).unwrap();
    assert_eq!(startup.exit, None);
    let client = startup.client.expect("a client");
    assert_eq!(client.exit, "vpnproof-turn1");
    assert_eq!(client.choices.on_agent_gone, OnAgentGone::Hold);
    assert_eq!(client.profile, VpnProfile::Balanced);
    assert_eq!(client.path, VpnPath::Automatic);
    assert!(!client.choices.local_network);
    assert!(!client.include_citadel);
    let SendThrough::OnlyNetworks(nets) = client.choices.send_through else {
        panic!("everything sent")
    };
    assert_eq!(nets[0], net("9.9.9.9/32"));
    assert_eq!(nets.len(), 4);
}

#[test]
fn a_file_says_whether_citadels_own_traffic_goes_through() {
    let line = "include_citadel = false\n";
    let included = parse(&swapped(CLIENT, line, "include_citadel = true\n")).unwrap();
    assert!(included.client.unwrap().include_citadel);
    let unsaid = parse(&swapped(CLIENT, line, "")).unwrap_err();
    assert!(unsaid.to_string().contains("include_citadel"), "{unsaid}");
}

#[test]
fn the_retired_hold_limit_is_named_not_ignored() {
    let old = swapped(
        CLIENT,
        "local_network = false\n",
        "local_network = false\nhold_limit_secs = 600\n",
    );
    let refused = parse(&old).unwrap_err();
    assert!(matches!(
        refused,
        StartupError::Retired {
            key: "client.hold_limit_secs",
            ..
        }
    ));
    assert!(refused.to_string().contains("no time limit"));
}

#[test]
fn the_retired_udp_port_is_named_not_ignored() {
    let old = swapped(
        EXIT,
        "password_file = ",
        "udp_port = 7600\npassword_file = ",
    );
    let refused = parse(&old).unwrap_err();
    assert!(matches!(
        refused,
        StartupError::Retired {
            key: "account.udp_port",
            ..
        }
    ));
    assert!(refused
        .to_string()
        .contains("chosen by the system; remove udp_port"));
}

#[test]
fn an_unknown_or_missing_key_is_refused() {
    let unknown = swapped(
        EXIT,
        "records = \"counts\"\n",
        "records = \"counts\"\nmtu = 1400\n",
    );
    assert!(matches!(parse(&unknown), Err(StartupError::Syntax(_))));
    let missing = swapped(EXIT, "masquerade_ports = \"10000-48999\"\n", "");
    assert!(matches!(parse(&missing), Err(StartupError::Syntax(_))));
}

#[test]
fn each_value_that_parses_but_cannot_be_used_is_refused_by_name() {
    let cases = [
        (EXIT, "version = 1", "version = 2"),
        (
            EXIT,
            "masquerade_ports = \"10000-48999\"",
            "masquerade_ports = \"0-100\"",
        ),
        (EXIT, "device = \"cvpnproof0\"", "device = \"cvpn proof\""),
        (
            EXIT,
            "v4_pool = \"10.77.0.0/24\"",
            "v4_pool = \"fd00::/64\"",
        ),
        (EXIT, "nft = \"/usr/sbin/nft\"", "nft = \"nft\""),
        (
            EXIT,
            "resolvers = [\"9.9.9.9\", \"2620:fe::fe\"]",
            "resolvers = []",
        ),
        (
            EXIT,
            "bandwidth_kbps_per_peer = \"unlimited\"",
            "bandwidth_kbps_per_peer = \"lots\"",
        ),
        (CLIENT, "send_through = [", "send_through = [\"all\", "),
        (
            CLIENT,
            "/run/citadel-vpn-proof-helper/helper.sock",
            "helper.sock",
        ),
    ];
    for (file, from, to) in cases {
        let refused = parse(&swapped(file, from, to));
        assert!(
            matches!(
                refused,
                Err(StartupError::Invalid { .. }
                    | StartupError::Exit(_)
                    | StartupError::Version(2))
            ),
            "{to}: {refused:?}"
        );
    }
}

/// 07 §7.12: a node uses an exit and is one at once, each side as its own section says.
#[test]
fn a_file_may_name_an_exit_to_use_and_one_to_be() {
    let both = format!("{CLIENT}\n{}", &EXIT[EXIT.find("[exit]").unwrap()..]);
    let startup = parse(&both).unwrap();
    assert_eq!(startup.client, parse(CLIENT).unwrap().client);
    assert_eq!(startup.exit, parse(EXIT).unwrap().exit);
}

#[test]
fn a_file_that_names_nothing_to_do_is_refused_and_forwarding_alone_is_something() {
    let none = &CLIENT[..CLIENT.find("[client]").unwrap()];
    assert_eq!(parse(none), Err(StartupError::NoRole));
    let relay = format!("{none}[relay]\nvpn_relay = true\n");
    let startup = parse(&relay).unwrap();
    assert_eq!((startup.client, startup.exit), (None, None));
    assert_eq!(startup.vpn_relay, Some(true));
}

const NAMED: &str = "[peers]\naccept = [\"vpnproof-turn2\"]\n";

fn workspace(restate: u64) -> String {
    format!("[peers.workspace]\nrestate_every_secs = {restate}\n")
}

/// 07 §7.10: an exit may serve the workspace, its restatement required in the file and a
/// verdict good for two of them; the renderer's `--audience workspace` writes it. The retired
/// grace key is refused.
#[test]
fn an_exit_may_serve_the_workspace_and_its_verdicts_last_two_namings() {
    let startup = parse(EXIT_WORKSPACE).unwrap();
    assert!(startup.exit.is_some());
    let checks = WorkspaceChecks {
        restate_every: std::time::Duration::from_secs(300),
    };
    assert_eq!(startup.peers, Peers::Workspace(checks));
    assert_eq!(checks.good_for(), std::time::Duration::from_secs(600));
    for refused in [
        "[peers.workspace]\n",
        "[peers.workspace]\nrestate_every_secs = 300\nverdict_good_for_secs = 3600\n",
    ] {
        assert!(matches!(
            parse(&swapped(EXIT, NAMED, refused)),
            Err(StartupError::Syntax(_))
        ));
    }
}

#[test]
fn a_workspace_audience_that_cannot_work_is_refused_by_name() {
    let both = format!("{NAMED}{}", workspace(300));
    let refused = |text: &str| match parse(text) {
        Err(StartupError::Invalid { key, .. }) => key,
        other => panic!("{other:?}"),
    };
    assert_eq!(refused(&swapped(EXIT, NAMED, &both)), "peers");
    assert_eq!(refused(&swapped(EXIT, NAMED, "[peers]\n")), "peers");
    assert_eq!(
        refused(&swapped(EXIT, NAMED, &workspace(0))),
        "peers.workspace.restate_every_secs"
    );
    let named_exit = "[peers]\naccept = [\"vpnproof-turn1\"]\n";
    let client = swapped(CLIENT, named_exit, &workspace(300));
    assert_eq!(refused(&client), "peers.workspace");
}
