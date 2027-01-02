//! The conformance of `get_from_os()` against a REAL device, for every profile with offload off
//! and on, and a Linux exit's egress against the real kernel.
//!
//! RUNNER NOTE: these need CAP_NET_ADMIN (Linux) and are `#[ignore]`d. CI's Linux VPN job runs them
//! with `sudo -E cargo test -p citadel_tun --test device -- --ignored --test-threads=1`. Never
//! run them on a developer's machine with sudo; macOS's utun would need root as well.
#![cfg(target_os = "linux")]

mod adopted_exit;
mod common;
mod exit_routes;

use citadel_tun::*;
use citadel_vpn::{ExitRules, IfAddr, IpNet, OwnNetworks, Packet};
use common::{next_udp_to, udp};
use futures::{SinkExt, StreamExt};
use std::net::{Ipv4Addr, UdpSocket};
use std::path::{Path, PathBuf};
use std::time::Duration;

const CASES: [(Performance, Offload); 4] = [
    (Performance::Balanced, Offload::Off),
    (Performance::Balanced, Offload::On),
    (Performance::MaxThroughput, Offload::Off),
    (Performance::MaxThroughput, Offload::On),
];

fn device(i: u8, profile: Performance, offload: Offload) -> OsPackets {
    OsPackets {
        device: DeviceSource::Open(OpenDevice {
            name: format!("citunt{i}"),
            setup: Setup::Configure {
                addresses: vec![IfAddr::new(Ipv4Addr::new(10, 99, i, 1).into(), 24).unwrap()],
            },
        }),
        mtu: MIN_MTU,
        profile,
        offload,
    }
}

fn gone(name: &str) -> bool {
    !Path::new(&format!("/sys/class/net/{name}")).exists()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs CAP_NET_ADMIN: CI's Linux VPN job runs it under sudo"]
async fn every_profile_carries_packets_both_ways_and_the_guard_removes_the_device() {
    for (i, (profile, offload)) in CASES.into_iter().enumerate() {
        let i = i as u8 + 1;
        let (me, peer) = (Ipv4Addr::new(10, 99, i, 1), Ipv4Addr::new(10, 99, i, 2));
        let (mut source, mut sink, guard) = get_from_os(device(i, profile, offload)).unwrap();

        // The OS to the source: a datagram routed into the device comes out as one packet.
        let sock = UdpSocket::bind((me, 0)).unwrap();
        sock.send_to(b"to the tunnel", (peer, 9)).unwrap();
        let got = tokio::time::timeout(Duration::from_secs(5), next_udp_to(&mut source, peer))
            .await
            .unwrap_or_else(|_| panic!("{profile:?}/{offload:?}: nothing read"));
        assert_eq!(&got.0[28..], b"to the tunnel", "{profile:?}/{offload:?}");

        // The sink to the OS: a packet written to the device is delivered to the local socket.
        sock.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        let port = sock.local_addr().unwrap().port();
        let packet = udp(peer, me, 5555, port, b"from the tunnel");
        sink.send(Packet(packet.as_slice().into())).await.unwrap();
        let mut buf = [0u8; 64];
        let (n, from) = sock
            .recv_from(&mut buf)
            .unwrap_or_else(|e| panic!("{profile:?}/{offload:?}: {e}"));
        assert_eq!((&buf[..n], from.port()), (&b"from the tunnel"[..], 5555));

        drop(guard);
        // What the OS had already queued (its own router solicitations) may come out first.
        let ended = async { while source.next().await.is_some() {} };
        tokio::time::timeout(Duration::from_secs(5), ended)
            .await
            .unwrap_or_else(|_| panic!("{profile:?}/{offload:?}: the source outlived its guard"));
        assert!(sink.send(Packet(packet.as_slice().into())).await.is_err());
        drop((source, sink));
        tokio::time::sleep(Duration::from_millis(200)).await;
        assert!(
            gone(&format!("citunt{i}")),
            "{profile:?}/{offload:?}: the device outlived its ends"
        );
    }
}

fn exit_rules() -> ExitRules {
    ExitRules {
        v4_pool: Some(IpNet::new(Ipv4Addr::new(10, 98, 0, 0).into(), 24).unwrap()),
        v6_prefix: None,
        resolvers: vec!["9.9.9.9".parse().unwrap()],
        block_private_destinations: true,
        block_outgoing_mail: true,
        blocked_ports: vec![],
        new_connections_per_second: 50,
        new_connections_per_second_total: 500,
        tracked_connections: 2000,
        tracked_connections_total: 8000,
        masquerade_ports: citadel_vpn::MasqueradePorts::Any,
    }
}

fn nft() -> PathBuf {
    ["/usr/sbin/nft", "/sbin/nft"]
        .iter()
        .map(PathBuf::from)
        .find(|p| p.exists())
        .expect("nft is installed")
}

fn table_exists() -> bool {
    std::process::Command::new(nft())
        .args(["list", "table", "inet", "citadel_vpn"])
        .output()
        .unwrap()
        .status
        .success()
}

/// The rule and the routes of the exit's own table, as `ip` shows them.
fn own_routes() -> String {
    let ip = |args: &[&str]| {
        let out = std::process::Command::new("ip")
            .args(args)
            .output()
            .unwrap();
        String::from_utf8_lossy(&out.stdout).into_owned()
    };
    let table = citadel_vpn::EXIT_ROUTES.to_string();
    ip(&["-4", "rule", "show", "pref", &table]) + &ip(&["-4", "route", "show", "table", &table])
}

fn table_text() -> String {
    let listed = std::process::Command::new(nft())
        .args(["list", "table", "inet", "citadel_vpn"])
        .output()
        .unwrap();
    String::from_utf8(listed.stdout).unwrap()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs CAP_NET_ADMIN and nft: CI's Linux VPN job runs it under sudo"]
async fn an_exit_installs_its_table_and_its_guard_takes_everything_back() {
    let rules = exit_rules();
    let config = OsPackets {
        device: DeviceSource::Open(OpenDevice {
            name: "citunx".into(),
            setup: Setup::Configure {
                addresses: gateway_addresses(&rules).unwrap(),
            },
        }),
        mtu: MIN_MTU,
        profile: Performance::MaxThroughput,
        offload: Offload::On,
    };
    let fwd = |dev: &str| {
        std::fs::read_to_string(format!("/proc/sys/net/ipv4/conf/{dev}/forwarding")).unwrap()
    };
    let uplink_before = fwd("lo");
    let (serve, guard, mut watch) = exit_serve(
        config,
        &rules,
        OwnNetworks::default(),
        ("citunx", "lo"),
        NftEgress::new(nft()).unwrap(),
    )
    .unwrap();
    assert!(table_exists());
    assert_eq!(fwd("citunx").trim(), "1");
    let routes = own_routes();
    assert!(
        routes.contains("iif citunx") && routes.contains("unreachable default"),
        "{routes}"
    );
    watch.check().unwrap();
    let net = |a: &str, p| IpNet::new(a.parse().unwrap(), p).unwrap();
    for (own, listed) in [
        (vec![net("2003:e1:1::", 64), net("203.0.113.7", 32)], true),
        (vec![], false),
    ] {
        watch.follow(OwnNetworks::new(&own)).unwrap();
        let table = table_text();
        for net in ["2003:e1:1::/64", "203.0.113.7"] {
            assert_eq!(table.contains(net), listed, "{net} in\n{table}");
        }
    }
    drop(guard);
    assert!(!table_exists(), "the table outlived the guard");
    assert_eq!(own_routes(), "", "the exit's routes outlived the guard");
    assert_eq!(
        fwd("lo"),
        uplink_before,
        "the uplink's forwarding was not put back"
    );
    drop(serve);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs CAP_NET_ADMIN and nft: CI's Linux VPN job runs it under sudo"]
async fn a_dual_stack_exit_starts_only_where_v6_forwards_and_writes_nothing_host_wide() {
    let mut rules = exit_rules();
    rules.v6_prefix = Some(IpNet::new("fd00:98::".parse().unwrap(), 64).unwrap());
    let config = OsPackets {
        device: DeviceSource::Open(OpenDevice {
            name: "citunx6".into(),
            setup: Setup::Configure {
                addresses: gateway_addresses(&rules).unwrap(),
            },
        }),
        mtu: MIN_MTU,
        profile: Performance::Balanced,
        offload: Offload::Off,
    };
    let read = |p: &str| std::fs::read_to_string(format!("/proc/sys/net/ipv6/conf/{p}")).unwrap();
    let forced = Path::new("/proc/sys/net/ipv6/conf/lo/force_forwarding").exists();
    let before = (read("all/forwarding"), read("lo/forwarding"));
    let started = exit_serve(
        config,
        &rules,
        OwnNetworks::default(),
        ("citunx6", "lo"),
        NftEgress::new(nft()).unwrap(),
    );
    if !forced && before.0.trim() == "0" {
        // A kernel without force_forwarding, and set-up has not turned all.forwarding on.
        assert!(
            started.is_err(),
            "a v6 exit started where v6 cannot be forwarded"
        );
        assert!(gone("citunx6"), "the refused exit left its device behind");
        return;
    }
    let (serve, guard, watch) = started.unwrap();
    watch.check().unwrap();
    drop(guard);
    assert_eq!((read("all/forwarding"), read("lo/forwarding")), before);
    drop(serve);
}
