//! The merged config, and the order the agent's relay mapping (`peer::turn::relay_config`) and
//! the SDK race it in.

use super::merge::merge;
use super::WorkspaceRelays;
use crate::kernel::requests::peer::turn::relay_config;
use citadel_internal_service_types::{IceServer, PeerTurnConfig, TurnPolicy};
use std::time::{Duration, UNIX_EPOCH};

const NOW: u64 = 1_800_000_000;

fn ice(label: &str, url: &str, priority: u8) -> IceServer {
    IceServer {
        urls: vec![url.to_string()],
        username: Some("u".into()),
        credential: Some("c".into()),
        label: Some(label.into()),
        region: None,
        priority: Some(priority),
        country: None,
    }
}

/// What `GetIceServers` hands a window: Citadel's VPS relay at 0 and Cloudflare's at 10.
fn citadel(policy: TurnPolicy, expires_at: u64) -> PeerTurnConfig {
    PeerTurnConfig {
        policy,
        ice_servers: vec![
            ice("Avarok relay 1", "turn:turn1.example:3478?transport=udp", 0),
            ice("Cloudflare TURN", "turn:cf.example:3478?transport=udp", 10),
        ],
        expires_at,
    }
}

fn ours(only_ours: bool, before: bool) -> WorkspaceRelays {
    WorkspaceRelays {
        ice_servers: vec![ice(
            "Office TURN",
            "turn:office.example:3478?transport=udp",
            if before { 0 } else { 20 },
        )],
        expires_at: NOW + 600,
        only_ours,
    }
}

fn labels(config: &PeerTurnConfig) -> Vec<&str> {
    config
        .ice_servers
        .iter()
        .map(|s| s.label.as_deref().unwrap())
        .collect()
}

#[test]
fn without_workspace_servers_the_window_config_is_unchanged() {
    let window = citadel(TurnPolicy::Fallback, NOW + 3600);
    assert_eq!(merge(Some(&window), None, NOW), Some(window.clone()));
    assert_eq!(merge(None, None, NOW), None);
}

#[test]
fn workspace_servers_join_citadels_and_the_sooner_expiry_holds() {
    let window = citadel(TurnPolicy::RelayOnly, NOW + 3600);
    let merged = merge(Some(&window), Some(&ours(false, true)), NOW).unwrap();
    assert_eq!(
        labels(&merged),
        ["Avarok relay 1", "Cloudflare TURN", "Office TURN"]
    );
    assert_eq!(
        merged.policy,
        TurnPolicy::RelayOnly,
        "the window's policy stands"
    );
    assert_eq!(merged.expires_at, NOW + 600);
}

#[test]
fn only_ours_drops_citadels_relays() {
    let window = citadel(TurnPolicy::Fallback, NOW + 3600);
    let merged = merge(Some(&window), Some(&ours(true, true)), NOW).unwrap();
    assert_eq!(labels(&merged), ["Office TURN"]);
    assert_eq!(merged.expires_at, NOW + 600);
}

#[test]
fn workspace_servers_stand_alone_when_the_window_gave_none_or_an_expired_one() {
    let merged = merge(None, Some(&ours(false, true)), NOW).unwrap();
    assert_eq!(labels(&merged), ["Office TURN"]);
    assert_eq!(merged.policy, TurnPolicy::Fallback);
    let stale = citadel(TurnPolicy::Fallback, NOW - 1);
    let merged = merge(Some(&stale), Some(&ours(false, true)), NOW).unwrap();
    assert_eq!(labels(&merged), ["Office TURN"]);
}

#[test]
fn an_expired_workspace_grant_is_not_used() {
    let window = citadel(TurnPolicy::Fallback, NOW + 3600);
    let mut expired = ours(true, true);
    expired.expires_at = NOW;
    assert_eq!(merge(Some(&window), Some(&expired), NOW), Some(window));
}

/// The SDK races the servers sharing the lowest priority first: "before" joins Citadel's own
/// relays in that tier, "after" waits behind Cloudflare.
#[test]
fn the_relay_list_carries_each_servers_tier() {
    let now = UNIX_EPOCH + Duration::from_secs(NOW);
    let window = citadel(TurnPolicy::Fallback, NOW + 3600);
    let first_tier = |relays: WorkspaceRelays| -> Vec<String> {
        let merged = merge(Some(&window), Some(&relays), NOW).unwrap();
        let config = relay_config(Some(&merged), now).expect("a relay config");
        let lowest = config
            .servers
            .iter()
            .filter_map(|s| s.priority)
            .min()
            .unwrap();
        let mut tier: Vec<String> = config
            .servers
            .iter()
            .filter(|s| s.priority == Some(lowest))
            .map(|s| s.relay.as_ref().unwrap().label.clone())
            .collect();
        tier.sort();
        tier
    };
    assert_eq!(
        first_tier(ours(false, true)),
        ["Avarok relay 1", "Office TURN"]
    );
    assert_eq!(first_tier(ours(false, false)), ["Avarok relay 1"]);
    assert_eq!(first_tier(ours(true, true)), ["Office TURN"]);
}
