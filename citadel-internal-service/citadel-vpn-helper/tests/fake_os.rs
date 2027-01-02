//! The helper's service over the recorded machine (feature `fake-os`), through the agent's own
//! client: a plan applied puts its rules in force and hands over a device both ends can use, and
//! a stop puts everything back.
#![cfg(all(unix, feature = "fake-os"))]

use std::os::unix::fs::DirBuilderExt;
use std::os::unix::net::UnixDatagram;
use std::path::PathBuf;
use std::time::Duration;

use citadel_vpn::{ClientChoices, Grant, IpNet, OnAgentGone, SendThrough};
use citadel_vpn_helper::server::fake_os::{framed, serve, unframed, FakeMachine};
use citadel_vpn_helper_client::HelperClient;

const WAIT: Duration = Duration::from_secs(10);

fn private_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("cvh-fake-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::DirBuilder::new().mode(0o700).create(&dir).unwrap();
    dir
}

fn plan() -> citadel_vpn::Plan {
    let net = |a: &str, p| IpNet::new(a.parse().unwrap(), p).unwrap();
    let grant = Grant {
        v4: Some(("10.77.0.9".parse().unwrap(), 16)),
        v6: None,
        routes: vec![net("0.0.0.0", 0)],
        resolvers: vec!["10.77.0.1".parse().unwrap()],
        mtu: citadel_vpn::VPN_MTU,
        round: 0,
        records: citadel_vpn::Records::Counts,
    };
    let choices = ClientChoices {
        send_through: SendThrough::All,
        local_network: true,
        on_agent_gone: OnAgentGone::Hold,
        accept_overlap: false,
    };
    citadel_vpn::plan(&grant, &choices, &[net("192.168.1.0", 24)]).unwrap()
}

#[test]
fn a_plan_is_in_force_with_a_working_device_until_it_is_stopped() {
    let run = private_dir("run");
    let journal = private_dir("journal");
    let socket = run.join("helper.sock");
    let machine = FakeMachine::default();
    let served = machine.clone();
    let (s, j) = (socket.clone(), journal.clone());
    std::thread::spawn(move || serve(&s, &j, &served));
    let mut client = (0..100)
        .find_map(|_| {
            HelperClient::connect(&socket, WAIT).ok().or_else(|| {
                std::thread::sleep(Duration::from_millis(50));
                None
            })
        })
        .expect("the helper answers");
    let carrier = "203.0.113.7".parse().unwrap();
    let applied = client.apply(7, &plan(), vec![carrier]).unwrap();
    let recorded = machine.recorded();
    assert!(recorded.rules.is_some(), "the plan's rules are in force");
    assert_eq!(
        recorded.dns,
        vec!["10.77.0.1".parse::<std::net::IpAddr>().unwrap()]
    );

    let agent = UnixDatagram::from(applied.fd);
    let device = machine.device().expect("a device is open");
    device.set_read_timeout(Some(WAIT)).unwrap();
    agent.set_read_timeout(Some(WAIT)).unwrap();
    let packet = [
        0x45u8, 0, 0, 20, 0, 0, 0, 0, 64, 17, 0, 0, 10, 77, 0, 9, 1, 1, 1, 1,
    ];
    device.send(&framed(&packet)).unwrap();
    let mut buf = [0u8; 2048];
    let n = agent.recv(&mut buf).unwrap();
    assert_eq!(
        unframed(&buf[..n]),
        packet,
        "the machine's packet reaches the agent"
    );
    agent.send(&buf[..n]).unwrap();
    let n = device.recv(&mut buf).unwrap();
    assert_eq!(
        unframed(&buf[..n]),
        packet,
        "the agent's packet reaches the machine"
    );

    client.stop().unwrap();
    let recorded = machine.recorded();
    assert_eq!(recorded.rules, None, "the stop removed the rules");
    assert!(
        recorded.routes.is_empty() && recorded.device.is_none(),
        "{recorded:?}"
    );
    let _ = std::fs::remove_dir_all(run);
    let _ = std::fs::remove_dir_all(journal);
}
