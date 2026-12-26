use super::*;
use citadel_internal_service_types::IceServer;

const NOW_SECS: u64 = 1_800_000_000;

fn now() -> SystemTime {
    UNIX_EPOCH + Duration::from_secs(NOW_SECS)
}

fn cloudflare_shaped(expires_at: u64) -> PeerTurnConfig {
    PeerTurnConfig {
        policy: WirePolicy::RelayOnly,
        ice_servers: vec![
            IceServer {
                urls: vec!["stun:stun.cloudflare.com:3478".into()],
                username: None,
                credential: None,
                label: None,
                region: None,
                priority: None,
                country: None,
            },
            IceServer {
                urls: vec![
                    "turns:turn.cloudflare.com:443?transport=tcp".into(),
                    "turn:turn.cloudflare.com:80?transport=tcp".into(),
                    "turn:turn.cloudflare.com:3478?transport=udp".into(),
                ],
                username: Some("u".into()),
                credential: Some("secret-credential".into()),
                label: Some("Cloudflare TURN".into()),
                region: None,
                priority: Some(10),
                country: None,
            },
        ],
        expires_at,
    }
}

#[test]
fn turn_urls_only_udp_first_tls_last() {
    let cfg = relay_config(Some(&cloudflare_shaped(NOW_SECS + 300)), now()).unwrap();
    let order: Vec<_> = cfg
        .servers
        .iter()
        .map(|s| (s.url.port, s.url.transport))
        .collect();
    assert_eq!(
        order,
        [
            (3478, TurnTransport::Udp),
            (80, TurnTransport::Tcp),
            (443, TurnTransport::Tls)
        ]
    );
    assert_eq!(cfg.policy, TurnPolicy::RelayOnly);
    assert!(cfg.servers.iter().all(|s| !s.is_expired_at(now())));
    assert!(!format!("{cfg:?}").contains("secret-credential"));
}

#[test]
fn absent_expired_or_empty_means_no_relay_for_fallback() {
    let fallback = |mut c: PeerTurnConfig| {
        c.policy = WirePolicy::Fallback;
        c
    };
    assert!(relay_config(None, now()).is_none());
    assert!(relay_config(Some(&fallback(cloudflare_shaped(NOW_SECS))), now()).is_none());
    assert!(relay_config(Some(&fallback(cloudflare_shaped(NOW_SECS - 1))), now()).is_none());
    let mut stun_only = fallback(cloudflare_shaped(NOW_SECS + 60));
    stun_only
        .ice_servers
        .retain(|s| s.urls.iter().all(|u| u.starts_with("stun:")));
    assert!(relay_config(Some(&stun_only), now()).is_none());
}

#[test]
fn relay_only_is_never_downgraded_to_direct() {
    for cfg in [cloudflare_shaped(NOW_SECS), cloudflare_shaped(NOW_SECS - 1)] {
        let relay = relay_config(Some(&cfg), now()).expect("relay-only must not become no relay");
        assert_eq!(relay.policy, TurnPolicy::RelayOnly);
        assert!(relay.servers.is_empty());
    }
    let mut no_credential = cloudflare_shaped(NOW_SECS + 60);
    for ice in no_credential.ice_servers.iter_mut() {
        ice.credential = None;
    }
    let relay =
        relay_config(Some(&no_credential), now()).expect("relay-only must not become no relay");
    assert!(relay.servers.is_empty());
}

/// Control: drop `with_relay` in `relay_config` and the first assertion fails.
#[test]
fn each_server_carries_the_name_its_entry_gave_it() {
    let mut cfg = cloudflare_shaped(NOW_SECS + 300);
    cfg.ice_servers.push(IceServer {
        urls: vec!["turn:turn1.example:3478?transport=udp".into()],
        username: Some("u".into()),
        credential: Some("c".into()),
        label: Some("Avarok relay 1".into()),
        region: Some("US East".into()),
        priority: Some(0),
        country: None,
    });
    let relay = relay_config(Some(&cfg), now()).unwrap();
    let named = |host: &str| {
        relay
            .servers
            .iter()
            .find(|s| s.url.host == host)
            .and_then(|s| s.relay.clone())
    };
    let ours = TurnRelayIdentity::new("Avarok relay 1", Some("US East".into()));
    assert_eq!(named("turn1.example"), ours);
    let rank = |host: &str| {
        relay
            .servers
            .iter()
            .find(|s| s.url.host == host)
            .and_then(|s| s.priority)
    };
    assert_eq!(
        (rank("turn1.example"), rank("turn.cloudflare.com")),
        (Some(0), Some(10))
    );
    let cloudflare = TurnRelayIdentity::new("Cloudflare TURN", None);
    assert_eq!(named("turn.cloudflare.com"), cloudflare);
    assert_eq!(
        relay_report(ours.unwrap()),
        RelayReport {
            label: "Avarok relay 1".into(),
            region: Some("US East".into())
        }
    );
}

#[test]
fn an_entry_without_a_usable_name_names_nothing() {
    let entry = |label: Option<&str>| IceServer {
        urls: vec![],
        username: None,
        credential: None,
        label: label.map(str::to_string),
        region: None,
        priority: None,
        country: None,
    };
    assert_eq!(relay_identity(&entry(None)), None);
    assert_eq!(relay_identity(&entry(Some(""))), None);
    assert_eq!(relay_identity(&entry(Some(&"x".repeat(200)))), None);
}

#[test]
fn policy_maps_through() {
    let mut fallback = cloudflare_shaped(NOW_SECS + 300);
    fallback.policy = WirePolicy::Fallback;
    let cfg = relay_config(Some(&fallback), now()).unwrap();
    assert_eq!(cfg.policy, TurnPolicy::Fallback);
}

/// A volunteer member's tunnel is its own path on the wire: never a TURN relay, never the server.
#[test]
fn a_volunteer_s_path_is_reported_as_itself() {
    assert_eq!(path_report(P2pPath::PeerRelay), P2pPathReport::PeerRelay);
    assert_eq!(path_report(P2pPath::Turn), P2pPathReport::Turn);
    assert_eq!(
        path_report(P2pPath::ServerRelay),
        P2pPathReport::ServerRelay
    );
}
