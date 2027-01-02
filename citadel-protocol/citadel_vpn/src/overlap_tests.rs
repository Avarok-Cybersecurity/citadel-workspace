use crate::frame::Grant;
use crate::net::IpNet;
use crate::offer::Records;
use crate::overlap::*;
use crate::plan::OnAgentGone;
use crate::plan_build::*;

fn net(s: &str) -> IpNet {
    let (a, p) = s.split_once('/').unwrap();
    IpNet::new(a.parse().unwrap(), p.parse().unwrap()).unwrap()
}

fn nets(all: &[&str]) -> Vec<IpNet> {
    all.iter().map(|n| net(n)).collect()
}

fn found(through: SendThrough, local: &[&str]) -> Vec<(IpNet, IpNet)> {
    let grant = Grant {
        v4: Some(("10.77.0.9".parse().unwrap(), 16)),
        v6: Some("fd77::9".parse().unwrap()),
        resolvers: vec!["10.77.0.1".parse().unwrap(), "9.9.9.9".parse().unwrap()],
        routes: nets(&["0.0.0.0/0", "::/0"]),
        mtu: crate::VPN_MTU,
        round: 0,
        records: Records::Counts,
    };
    // Already accepted, or not: what overlaps is the same.
    let ask = |accept_overlap| {
        let choices = ClientChoices {
            send_through: through.clone(),
            local_network: true,
            on_agent_gone: OnAgentGone::Hold,
            accept_overlap,
        };
        overlaps(&grant, &choices, &nets(local)).unwrap()
    };
    assert_eq!(ask(true), ask(false));
    ask(false).iter().map(|o| (o.granted, o.local)).collect()
}

#[test]
fn every_overlap_is_named_not_the_first() {
    let local = ["10.77.8.0/24", "192.168.1.0/24", "9.9.9.0/24", "fd77::/64"];
    assert_eq!(
        found(SendThrough::All, &local),
        [
            (net("10.77.0.0/16"), net("10.77.8.0/24")),
            (net("fd77::/64"), net("fd77::/64")),
            (net("9.9.9.9/32"), net("9.9.9.0/24")),
        ]
    );
    // One home network over both the exit's network and its resolver.
    assert_eq!(found(SendThrough::All, &["10.77.0.0/24"]).len(), 2);
    assert_eq!(found(SendThrough::All, &["192.168.1.0/24"]), []);
}

#[test]
fn a_tunnel_for_chosen_networks_overlaps_with_those_and_not_with_a_resolver() {
    let chosen = SendThrough::OnlyNetworks(nets(&["172.20.0.0/16", "172.21.0.0/16"]));
    let local = ["172.20.1.0/24", "172.21.0.0/16", "9.9.9.0/24"];
    assert_eq!(
        found(chosen, &local),
        [
            (net("172.20.0.0/16"), net("172.20.1.0/24")),
            (net("172.21.0.0/16"), net("172.21.0.0/16")),
        ]
    );
}

#[test]
fn a_bypass_entry_that_shares_addresses_with_a_chosen_network_is_named_with_it() {
    let chosen = nets(&["172.20.0.0/16", "2001:db8:77::/48"]);
    for (entry, network) in [
        ("172.20.1.0/24", "172.20.0.0/16"),
        ("172.16.0.0/12", "172.20.0.0/16"),
        ("172.20.0.0/16", "172.20.0.0/16"),
        ("2001:db8:77:1::/64", "2001:db8:77::/48"),
    ] {
        let entries = nets(&["8.8.8.8/32", entry]);
        assert_eq!(
            against_chosen(&entries, &chosen),
            Some((net(entry), net(network)))
        );
    }
    let apart = nets(&["172.21.0.0/16", "8.8.8.8/32", "2001:db8:78::/48"]);
    assert_eq!(against_chosen(&apart, &chosen), None);
    assert_eq!(against_chosen(&nets(&["10.0.0.0/8"]), &[]), None);
}
