use super::address_literal;
use std::io::ErrorKind;

#[test]
fn an_ipv4_literal_is_its_own_address() {
    let addr = address_literal("127.0.0.1:25522").expect("literal");
    assert_eq!(addr.to_string(), "127.0.0.1:25522");
}

#[test]
fn an_ipv6_literal_is_its_own_address() {
    let addr = address_literal("[::1]:443").expect("literal");
    assert_eq!(addr.port(), 443);
    assert!(addr.ip().is_loopback());
}

#[test]
fn a_name_is_refused_not_guessed() {
    for name in ["localhost:25522", "org.avarok.net:443", "127.0.0.1"] {
        let err = address_literal(name).expect_err(name);
        assert_eq!(err.kind(), ErrorKind::Unsupported, "{name}");
        assert!(err.to_string().contains(name), "{err}");
    }
}

#[cfg(not(target_arch = "wasm32"))]
#[tokio::test]
async fn native_lookup_keeps_resolving_literals_through_tokio() {
    let addrs: Vec<_> = super::lookup_host("127.0.0.1:9")
        .await
        .expect("resolve")
        .collect();
    assert_eq!(addrs, vec!["127.0.0.1:9".parse().unwrap()]);
}
