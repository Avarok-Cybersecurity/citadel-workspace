//! Reading the tools' answers. Pure, so each parser is tested with real output.

use std::collections::BTreeMap;
use std::net::IpAddr;

use crate::core::route::{interface_ok, Hop};

/// `ip -4 route show default`: the first `default via <gw> dev <if>`.
pub fn ip_default(text: &str) -> Option<Hop> {
    text.lines().find_map(|line| {
        let t: Vec<&str> = line.split_whitespace().collect();
        let via = t.iter().position(|w| *w == "via")?;
        let dev = t.iter().position(|w| *w == "dev")?;
        (t.first() == Some(&"default")).then_some(())?;
        let addr: IpAddr = t.get(via + 1)?.parse().ok()?;
        let dev = t.get(dev + 1)?;
        interface_ok(dev).then(|| Hop {
            addr,
            dev: (*dev).to_owned(),
        })
    })
}

/// `netstat -rn -f inet|inet6`: the first `default` line whose gateway is an address (not a
/// link, not scoped) and whose interface is a plain name.
pub fn netstat_default(text: &str) -> Option<Hop> {
    text.lines().find_map(|line| {
        let t: Vec<&str> = line.split_whitespace().collect();
        if t.first() != Some(&"default") || t.len() < 4 {
            return None;
        }
        let addr: IpAddr = t[1].parse().ok()?;
        let dev = t[3];
        interface_ok(dev).then(|| Hop {
            addr,
            dev: dev.to_owned(),
        })
    })
}

/// `scutil`'s `show` of a dictionary: `key : value` and `key : <array> { 0 : a 1 : b }`, each as
/// a list of strings.
pub fn scutil_dict(text: &str) -> BTreeMap<String, Vec<String>> {
    let mut out = BTreeMap::new();
    let mut array: Option<(String, Vec<String>)> = None;
    for line in text.lines().map(str::trim) {
        if line == "}" {
            if let Some((k, v)) = array.take() {
                out.insert(k, v);
            }
            continue;
        }
        let Some((key, value)) = line.split_once(" : ") else {
            continue;
        };
        match (&mut array, value) {
            (Some((_, items)), v) => items.push(v.to_owned()),
            (None, v) if v.starts_with("<array>") => array = Some((key.to_owned(), Vec::new())),
            (None, v) if !v.starts_with('<') => {
                out.insert(key.to_owned(), vec![v.to_owned()]);
            }
            (None, _) => {}
        }
    }
    out
}

/// A DNS search domain or a service id, safe to hand back to scutil.
pub fn token_ok(s: &str, extra: &[u8]) -> bool {
    (1..=253).contains(&s.len())
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || extra.contains(&b))
}

/// The token `pfctl -E` prints for its reference: `Token : 1234`.
pub fn pf_token(text: &str) -> Option<String> {
    text.lines().find_map(|l| {
        let v = l.trim().strip_prefix("Token : ")?;
        v.bytes().all(|b| b.is_ascii_digit()).then(|| v.to_owned())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_linuxs_default_route() {
        let text = "default via 192.168.1.1 dev wlp2s0 proto dhcp src 192.168.1.20 metric 600\n";
        let hop = ip_default(text).unwrap();
        assert_eq!(hop.addr, "192.168.1.1".parse::<IpAddr>().unwrap());
        assert_eq!(hop.dev, "wlp2s0");
        assert_eq!(ip_default("default dev ppp0 scope link\n"), None);
        assert_eq!(ip_default(""), None);
    }

    #[test]
    fn reads_macoss_default_route() {
        let text = "Routing tables\n\nInternet:\nDestination        Gateway            Flags               Netif Expire\ndefault            link#22            UCSIg               utun4\ndefault            192.168.1.1        UGScg                 en0\n";
        let hop = netstat_default(text).unwrap();
        assert_eq!(
            (hop.addr.to_string(), hop.dev.as_str()),
            ("192.168.1.1".into(), "en0")
        );
        let v6 = "default                                 fe80::1%en0                             UGcIg                 en0\n";
        assert_eq!(netstat_default(v6), None, "a scoped gateway is not kept");
    }

    #[test]
    fn reads_scutils_dictionaries() {
        let text = "<dictionary> {\n  DomainName : home.arpa\n  SearchDomains : <array> {\n    0 : home.arpa\n  }\n  ServerAddresses : <array> {\n    0 : 192.168.1.1\n    1 : fd00::1\n  }\n}\n";
        let d = scutil_dict(text);
        assert_eq!(d["ServerAddresses"], vec!["192.168.1.1", "fd00::1"]);
        assert_eq!(d["SearchDomains"], vec!["home.arpa"]);
        assert_eq!(d["DomainName"], vec!["home.arpa"]);
        let primary = scutil_dict(
            "<dictionary> {\n  PrimaryInterface : en0\n  PrimaryService : 8C1A-44\n}\n",
        );
        assert_eq!(primary["PrimaryService"], vec!["8C1A-44"]);
        assert!(scutil_dict("  No such key\n").is_empty());
    }

    #[test]
    fn tokens_and_pf_references() {
        assert!(token_ok("home.arpa", b".-"));
        assert!(!token_ok("a b", b".-") && !token_ok("x;y", b".-") && !token_ok("", b"-"));
        assert_eq!(
            pf_token("pf enabled\nToken : 13958734\n").as_deref(),
            Some("13958734")
        );
        assert_eq!(pf_token("Token : 1; rm"), None);
    }
}
