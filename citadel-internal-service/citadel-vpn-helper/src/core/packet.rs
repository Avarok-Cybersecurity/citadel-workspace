//! Reads the rules the renderers wrote the way their firewall does, first match wins, for the
//! few shapes they write. Test code: a line it does not know fails the test, so a new shape is
//! never silently skipped. The real parsers check the text itself in the root CI job.

use std::net::IpAddr;

use citadel_vpn::IpNet;

use crate::core::rules::Rules;
use crate::core::{nft, pf};

/// A TCP packet on its way out by `dev`.
pub struct Out<'a> {
    pub dev: &'a str,
    pub to: IpAddr,
    pub port: u16,
    /// Of a connection that was open before the rules were loaded.
    pub open: bool,
    /// Sent by a socket the agent made for itself.
    pub agent: bool,
}

/// Whether a packet to `to`, by `dev`, leaves under `r`. Both firewalls must agree; `lo` is each
/// one's own loopback.
pub fn leaves(r: &Rules, dev: &str, to: &str, port: u16) -> bool {
    let out = |dev, open| Out {
        dev,
        to: to.parse().unwrap(),
        port,
        open,
        agent: false,
    };
    let n = nft_lets_out(
        &nft::render(r, Some(47_110)).unwrap().unwrap(),
        &out(dev, false),
    );
    let mac = if dev == "lo" { "lo0" } else { dev };
    let anchor = pf::render(r).unwrap().unwrap();
    let p = pf_lets_out(&anchor, &out(mac, false));
    assert_eq!(n, p, "nft and pf disagree on {to}:{port} by {dev}");
    // Nothing was open by a device that was not there.
    if r.device.as_deref() != Some(dev) {
        let open = pf_lets_out(&anchor, &out(mac, true));
        assert_eq!(p, open, "pf cuts what was open to {to}:{port} by {dev}");
    }
    n
}

/// The agent's own packet to its server, by a machine's own link: Linux knows the agent, macOS its
/// server's address.
pub fn agents_leaves(r: &Rules, dev: &str, server: &str, port: u16) -> bool {
    let out = |open, agent| Out {
        dev,
        to: server.parse().unwrap(),
        port,
        open,
        agent,
    };
    let table = nft::render(r, Some(47_110)).unwrap().unwrap();
    assert!(
        !nft_lets_out(&table, &out(false, false)),
        "another program's"
    );
    let anchor = pf::render(r).unwrap().unwrap();
    nft_lets_out(&table, &out(false, true))
        && pf_lets_out(&anchor, &out(false, true))
        && pf_lets_out(&anchor, &out(true, true))
}

fn among(list: &str, to: IpAddr) -> bool {
    list.split([' ', ',']).filter(|w| !w.is_empty()).any(|w| {
        let net = match w.split_once('/') {
            Some((a, p)) => IpNet::new(a.parse().unwrap(), p.parse().unwrap()).unwrap(),
            None => IpNet::host(w.parse().unwrap()),
        };
        net.contains(to)
    })
}

/// What stands between `{` and `}` after `key`, and the rest of the line.
fn braces<'a>(line: &'a str, key: &str) -> Option<(&'a str, &'a str)> {
    let rest = line.strip_prefix(key)?.strip_prefix(" { ")?;
    rest.split_once(" }").map(|(l, r)| (l, r.trim_start()))
}

pub fn nft_lets_out(table: &str, p: &Out<'_>) -> bool {
    // A packet on its way out passes no other chain.
    let output = table.split_once("chain output {").unwrap().1;
    let output = output.split_once("\n  }").unwrap().0;
    let rules = output.lines().map(str::trim);
    for rule in rules.filter(|l| !l.is_empty() && !l.starts_with("type")) {
        if let Some(verdict) = nft_rule(rule, p) {
            return verdict;
        }
    }
    true
}

fn nft_rule(mut l: &str, p: &Out<'_>) -> Option<bool> {
    let v4 = p.to.is_ipv4();
    loop {
        l = l.trim_start();
        if l == "accept" {
            return Some(true);
        }
        if l == "drop" || l.starts_with("reject") {
            return Some(false);
        }
        // These need another protocol or port than any packet asked about here.
        if l.starts_with("udp sport") || l.starts_with("icmpv6 type") {
            return None;
        }
        let (holds, rest) = if let Some(r) = l.strip_prefix("oifname != \"") {
            let (d, r) = r.split_once('"').unwrap();
            (d != p.dev, r)
        } else if let Some(r) = l.strip_prefix("oifname \"") {
            let (d, r) = r.split_once('"').unwrap();
            (d == p.dev, r)
        } else if let Some(r) = l.strip_prefix("meta l4proto { tcp, udp } th dport { 53, 853 }") {
            ([53, 853].contains(&p.port), r)
        } else if let Some(r) = l.strip_prefix("meta l4proto { tcp, udp } meta skgid 47110") {
            (p.agent, r)
        } else if let Some(r) = l.strip_prefix("meta l4proto tcp") {
            (true, r)
        } else if let Some(r) = l.strip_prefix("meta nfproto ipv4") {
            (v4, r)
        } else if let Some(r) = l.strip_prefix("meta nfproto ipv6") {
            (!v4, r)
        } else if let Some((list, r)) = braces(l, "ip daddr !=") {
            (v4 && !among(list, p.to), r)
        } else if let Some((list, r)) = braces(l, "ip6 daddr !=") {
            (!v4 && !among(list, p.to), r)
        } else if let Some((list, r)) = braces(l, "ip daddr") {
            (v4 && among(list, p.to), r)
        } else if let Some((list, r)) = braces(l, "ip6 daddr") {
            (!v4 && among(list, p.to), r)
        } else {
            panic!("an nft rule this reader does not know: {l}");
        };
        if !holds {
            return None;
        }
        l = rest;
    }
}

pub fn pf_lets_out(anchor: &str, p: &Out<'_>) -> bool {
    let mut tables: Vec<(&str, &str)> = Vec::new();
    for line in anchor.lines() {
        if let Some(t) = line.strip_prefix("table ") {
            let (name, rest) = t.split_once(" const").unwrap();
            tables.push((name, braces(rest, "").unwrap().0));
        } else if line.starts_with("block drop in ") {
            // For what comes in.
        } else if let Some(verdict) = pf_rule(line, p, &tables) {
            return verdict;
        }
    }
    true
}

fn pf_rule(line: &str, p: &Out<'_>, tables: &[(&str, &str)]) -> Option<bool> {
    let v4 = p.to.is_ipv4();
    let (verdict, mut l) = match line.strip_prefix("pass") {
        Some(rest) => (true, rest),
        None => (false, line.strip_prefix("block return").expect(line)),
    };
    loop {
        l = l.trim_start();
        if ["", "no state", "keep state (if-bound)"].contains(&l) {
            // A pass that keeps state (the default) matches a connection's first packet alone:
            // `pfctl -n -v` shows `flags S/SA` added to it.
            return (!(verdict && p.open) || l == "no state").then_some(verdict);
        }
        // Address configuration: other protocols or ports than any packet asked about here.
        if l.starts_with("proto udp from any port") || l.starts_with("proto icmp6") {
            return None;
        }
        let (holds, rest) = if let Some(r) = l.strip_prefix("on ") {
            let (not, r) = r.strip_prefix("! ").map_or((false, r), |r| (true, r));
            let (d, r) = r.split_once(' ').unwrap();
            ((d == p.dev) != not, r)
        } else if let Some(r) = ["quick", "out", "all", "proto { tcp udp }", "to any"]
            .iter()
            .find_map(|w| l.strip_prefix(w))
        {
            (true, r)
        } else if let Some(r) = l.strip_prefix("inet6") {
            (!v4, r)
        } else if let Some(r) = l.strip_prefix("inet") {
            (v4, r)
        } else if let Some((_, r)) = braces(l, "port") {
            ([53, 853].contains(&p.port), r)
        } else if let Some((list, r)) = braces(l, "to") {
            (among(list, p.to), r)
        } else if let Some(r) = l.strip_prefix("to <") {
            let (name, r) = r.split_once('>').unwrap();
            let (_, list) = tables
                .iter()
                .find(|(n, _)| *n == format!("<{name}>"))
                .unwrap();
            (among(list, p.to), r)
        } else {
            panic!("a pf rule this reader does not know: {l}");
        };
        if !holds {
            return None;
        }
        l = rest;
    }
}
