//! `decide_public`: each refusal beside the nearest thing that is allowed.

use super::*;

const SITE: &str = "93.184.216.34";
const SITE_V6: &str = "2606:2800:220:1:248:1893:25c8:1946";

fn own() -> OwnPlaces {
    let network = |address: &str, prefix| Network {
        address: ip(address),
        prefix,
    };
    OwnPlaces {
        hosts: vec!["chat.acme.example".into(), "*.pages.example".into()],
        networks: vec![
            network("2001:4860:1:2:aaaa::1", 64),
            network("8.20.30.40", 24),
            network("9.9.9.9", 32),
        ],
    }
}

fn open(url: &str, addresses: &[&str]) -> Verdict {
    let resolved: Vec<IpAddr> = addresses.iter().map(|a| ip(a)).collect();
    decide_public(&get(url), None, &resolved, &own(), &deployment())
}

#[test]
fn a_site_nobody_listed_is_opened_at_the_address_that_was_checked() {
    for url in [
        "https://example.com/a?b=c",
        "https://sub.example.co.uk/",
        "https://example.com:8443/",
    ] {
        let Verdict::Allow(allowed) = open(url, &[SITE, SITE_V6]) else {
            panic!("{url}");
        };
        let connect: Vec<IpAddr> = allowed.connect.iter().map(|s| s.ip()).collect();
        assert_eq!(connect, [ip(SITE), ip(SITE_V6)], "{url}");
    }
    assert!(open("https://93.184.216.34/", &[]).is_allowed());
}

#[test]
fn only_https_on_a_web_port_and_only_a_plain_url() {
    assert_eq!(
        reason(open("http://example.com/", &[SITE])),
        DenyReason::Scheme
    );
    for url in ["https://example.com:22/", "https://example.com:25/"] {
        assert_eq!(reason(open(url, &[SITE])), DenyReason::NotListed, "{url}");
    }
    assert_eq!(
        reason(open("https://example.com:12345/", &[SITE])),
        DenyReason::AgentPort
    );
    for url in [
        "https://user:secret@example.com/",
        "https://*.example.com/",
        "https://[::1]/",
        "https://0x7f.1/",
        "https://2130706433/",
        "file:///etc/passwd",
    ] {
        assert!(
            matches!(reason(open(url, &[SITE])), DenyReason::Url(_)),
            "{url}"
        );
    }
}

/// Each on its own, and beside a public address: one bad answer refuses the name.
#[test]
fn no_address_that_is_not_a_public_site_s() {
    for address in [
        "127.0.0.1",
        "0.0.0.0",
        "10.0.0.5",
        "172.16.0.1",
        "192.168.1.1",
        "100.64.0.1",
        "169.254.1.1",
        "169.254.169.254",
        "100.100.100.200",
        "224.0.0.1",
        "255.255.255.255",
        "::1",
        "::",
        "fe80::1",
        "fd00::1",
        "fd00:ec2::254",
        "ff02::1",
        "::ffff:127.0.0.1",
        "::ffff:192.168.1.1",
        "64:ff9b::a00:5",
        "2002:7f00:1::",
    ] {
        for addresses in [&[address][..], &[SITE, address]] {
            let verdict = open("https://example.com/", addresses);
            assert!(
                matches!(
                    reason(verdict),
                    DenyReason::Address(..) | DenyReason::Metadata(_)
                ),
                "{addresses:?}"
            );
        }
    }
    for literal in ["127.0.0.1", "10.0.0.5", "169.254.169.254", "192.168.1.1"] {
        assert!(!open(&format!("https://{literal}/"), &[]).is_allowed());
    }
}

#[test]
fn the_computer_s_own_addresses_and_networks_are_refused_though_public() {
    for (mine, next_to_it) in [
        ("2001:4860:1:2::99", "2001:4860:1:3::99"),
        ("2001:4860:1:2:aaaa::1", "2001:4860:1:1::1"),
        ("8.20.30.1", "8.20.31.1"),
        ("9.9.9.9", "9.9.9.10"),
        ("::ffff:9.9.9.9", "::ffff:9.9.9.10"),
    ] {
        for addresses in [&[mine][..], &[SITE, mine]] {
            let refused = reason(open("https://example.com/", addresses));
            assert_eq!(refused, DenyReason::OwnNetwork(ip(mine)));
        }
        let allowed = open("https://example.com/", &[next_to_it]);
        assert!(allowed.is_allowed(), "{next_to_it}");
    }
    let literal = reason(open("https://9.9.9.9/", &[]));
    assert_eq!(literal, DenyReason::OwnNetwork(ip("9.9.9.9")));
}

#[test]
fn the_workspace_s_own_hosts_and_the_names_below_them_are_refused() {
    for host in [
        "chat.acme.example",
        "CHAT.acme.example",
        "api.chat.acme.example",
        "pages.example",
        "acme.pages.example",
    ] {
        let refused = reason(open(&format!("https://{host}/"), &[SITE]));
        assert_eq!(refused, DenyReason::OwnHost, "{host}");
    }
    for host in [
        "acme.example",
        "notchat.acme.example",
        "chat.acme.example.com",
    ] {
        assert!(
            open(&format!("https://{host}/"), &[SITE]).is_allowed(),
            "{host}"
        );
    }
    assert_eq!(
        reason(open(&format!("https://{PAGE}/"), &[SITE])),
        DenyReason::PageOrigin
    );
    for agent in ["local.avarok.net", "x.local.avarok.net"] {
        let refused = reason(open(&format!("https://{agent}/"), &[SITE]));
        assert_eq!(refused, DenyReason::AgentHost, "{agent}");
    }
}

#[test]
fn no_header_says_who_asks() {
    let with = |name: &str| {
        let headers = [(name.to_string(), "x".to_string())];
        let request = EgressRequest {
            headers: &headers,
            ..get("https://example.com/")
        };
        decide_public(&request, None, &[ip(SITE)], &own(), &deployment())
    };
    for name in [
        "authorization",
        "cookie",
        "x-user",
        "x-api-key",
        "referer",
        "origin",
        "from",
        "Cookie",
    ] {
        assert_eq!(reason(with(name)), DenyReason::Headers, "{name}");
    }
    for name in PUBLIC_HEADERS {
        assert!(with(name).is_allowed(), "{name}");
    }
}

#[test]
fn a_redirect_is_judged_from_the_start_and_stays_on_its_host() {
    let Verdict::Allow(first) = open("https://example.com/", &[SITE]) else {
        panic!("refused")
    };
    let next = |url: &str, hop, address: &str| {
        let resolved = [ip(address)];
        decide_public(
            &get(url),
            Some((&first, hop)),
            &resolved,
            &own(),
            &deployment(),
        )
    };
    assert!(next("https://example.com/b", 1, SITE).is_allowed());
    let other = reason(next("https://example.org/", 1, SITE));
    assert_eq!(other, DenyReason::RedirectOffHost);
    let plain = reason(next("http://example.com/", 1, SITE));
    assert_eq!(plain, DenyReason::RedirectDowngrade);
    let endless = reason(next("https://example.com/", MAX_REDIRECTS + 1, SITE));
    assert_eq!(endless, DenyReason::TooManyRedirects);
    let mine = reason(next("https://example.com/", 1, "8.20.30.1"));
    assert_eq!(mine, DenyReason::OwnNetwork(ip("8.20.30.1")));
    assert!(!next("https://example.com/", 1, "10.0.0.1").is_allowed());
    let own_host = reason(next("https://chat.acme.example/", 1, SITE));
    assert_eq!(own_host, DenyReason::OwnHost);
}

/// A name's first answer is not remembered for its second: each is judged as it came.
#[test]
fn a_name_that_changes_its_answer_is_judged_by_each() {
    assert!(open("https://example.com/", &[SITE]).is_allowed());
    assert!(!open("https://example.com/", &["192.168.0.1"]).is_allowed());
    assert_eq!(
        reason(open("https://example.com/", &[])),
        DenyReason::NoAddress
    );
}
