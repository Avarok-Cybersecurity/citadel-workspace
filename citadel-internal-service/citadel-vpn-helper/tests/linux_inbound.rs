//! What comes in from the tunnel on a real Linux machine, as root, inside network namespaces:
//! whoever runs the VPN server is at its other end and reaches no program on this computer. Run
//! by the `vpn_helper_root` CI job: `sudo <this binary> --ignored --test-threads=1`.
#![cfg(target_os = "linux")]

mod common;

use std::io::Write;
use std::process::{Command, Stdio};

use citadel_vpn_helper::core::nft;
use citadel_vpn_helper::core::rules::Rules;

use common::{setup, sh, teardown, CLIENT};

/// The other end of the tunnel, as its own machine; the veth pair stands in for the tunnel.
const SERVER: &str = "cvhserver";
const TUNNEL: &str = "citvpn0";
const LISTENS: &str =
    "import socket; s = socket.create_server(('', 7777)); print('UP', flush=True)\n\
    while True: s.accept()[0].sendall(b'reached')";

fn asks(from: &str, to: &str) -> String {
    let ask = format!(
        "import socket; print(socket.create_connection(('{to}', 7777), 2).recv(16).decode())"
    );
    let out = Command::new("ip")
        .args(["netns", "exec", from, "python3", "-c", &ask])
        .output()
        .unwrap();
    String::from_utf8_lossy(&out.stdout).trim().to_owned()
}

fn listens(on: &str) -> std::process::Child {
    use std::io::BufRead;
    let mut child = Command::new("ip")
        .args(["netns", "exec", on, "python3", "-c", LISTENS])
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut line = String::new();
    std::io::BufReader::new(child.stdout.take().unwrap())
        .read_line(&mut line)
        .unwrap();
    assert_eq!(line.trim(), "UP");
    child
}

#[test]
#[ignore]
fn the_vpn_server_opens_nothing_on_this_computer_and_its_answers_arrive() {
    setup();
    sh(&format!(
        "ip netns add {SERVER} && ip link add {TUNNEL} netns {CLIENT} type veth peer name far netns {SERVER} \
         && ip netns exec {CLIENT} ip addr add 10.77.0.2/24 dev {TUNNEL} \
         && ip netns exec {CLIENT} ip link set {TUNNEL} up \
         && ip netns exec {SERVER} ip addr add 10.77.0.1/24 dev far \
         && ip netns exec {SERVER} ip link set far up"
    ));
    let mut programs = [listens(CLIENT), listens(SERVER)];
    assert_eq!(
        asks(SERVER, "10.77.0.2"),
        "reached",
        "with no rules it is open"
    );

    let rules = Rules {
        rules: vec![citadel_vpn::FirewallRule::TunnelOnly {
            local_network: true,
        }],
        device: Some(TUNNEL.to_owned()),
        carriers: vec![],
        reserved: vec![],
    };
    let table = nft::replace_script(&nft::render(&rules, None).unwrap().unwrap());
    let mut load = Command::new("ip")
        .args(["netns", "exec", CLIENT, "nft", "-f", "-"])
        .stdin(Stdio::piped())
        .spawn()
        .unwrap();
    load.stdin
        .take()
        .unwrap()
        .write_all(table.as_bytes())
        .unwrap();
    assert!(load.wait().unwrap().success());

    assert_eq!(
        asks(SERVER, "10.77.0.2"),
        "",
        "the server reached a program"
    );
    assert_eq!(
        asks(CLIENT, "10.77.0.1"),
        "reached",
        "an answer did not arrive"
    );

    for program in &mut programs {
        program.kill().unwrap();
        program.wait().unwrap();
    }
    sh(&format!("ip netns del {SERVER}"));
    teardown();
}
