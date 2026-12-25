//! The menu-bar app's network row and switch: personal and relayed bytes kept apart, and the
//! switch changing an account's stored Volunteer Mode as its window would, and nothing else.

use super::{turn, usage_of};
use crate::kernel::conversations::kv::MemoryKv;
use crate::kernel::volunteer::store;
use citadel_internal_service_types::{
    PeerRelayConsent, TrafficBytes, VolunteerMode, VolunteerSettings,
};
use citadel_sdk::prelude::volunteer_relay::{ResourceLimit, VolunteerLimits, VpnRelayLimits};
use citadel_sdk::prelude::{ByteCount, NodeTrafficSnapshot};
use futures::future::BoxFuture;
use parking_lot::Mutex;

const ALICE: u64 = 42;

fn count(tx: u64, rx: u64) -> ByteCount {
    ByteCount { tx, rx }
}

/// Records what was given to the session; `fails` makes giving fail.
fn giver<'a>(
    given: &'a Mutex<Vec<(u64, VolunteerSettings)>>,
    fails: bool,
) -> impl FnOnce(u64, VolunteerSettings) -> BoxFuture<'a, Result<(), String>> + 'a {
    move |cid, s| {
        given.lock().push((cid, s));
        Box::pin(async move {
            match fails {
                true => Err("no session".into()),
                false => Ok(()),
            }
        })
    }
}

/// A member's own choice: limits of their own, calls on, consent withheld.
fn chosen(enabled: bool) -> VolunteerSettings {
    let mut limits = VolunteerLimits::DEFAULTS;
    limits.network.tunnels = ResourceLimit {
        total: 3,
        per_peer: 1,
    };
    VolunteerSettings {
        mode: VolunteerMode {
            enabled,
            limits,
            help_with_calls: true,
            vpn_relay: false,
            vpn_limits: VpnRelayLimits::UNLIMITED,
        },
        relay_use: PeerRelayConsent::Never,
    }
}

#[test]
fn every_class_of_the_agents_own_traffic_is_personal_and_forwarding_is_relay() {
    let traffic = NodeTrafficSnapshot {
        direct: count(1, 2),
        turn: count(10, 20),
        peer_relay: count(100, 200),
        relayed_p2p: count(1_000, 2_000),
        client_server: count(10_000, 20_000),
        group_broadcast: count(100_000, 200_000),
        volunteer_forwarded: count(7, 9),
    };
    let (personal, relay) = usage_of(&traffic);
    assert_eq!(
        personal,
        TrafficBytes {
            sent: 111_111,
            received: 222_222
        }
    );
    assert_eq!(
        relay,
        TrafficBytes {
            sent: 7,
            received: 9
        }
    );
}

#[test]
fn a_sum_past_u64_stays_at_the_top_instead_of_wrapping() {
    let traffic = NodeTrafficSnapshot {
        direct: count(u64::MAX, 1),
        turn: count(5, 1),
        ..NodeTrafficSnapshot::default()
    };
    assert_eq!(usage_of(&traffic).0.sent, u64::MAX);
}

#[tokio::test]
async fn turning_it_on_keeps_the_members_limits_and_consent_and_gives_it_to_the_session() {
    let (kv, given) = (MemoryKv::default(), Mutex::default());
    store::save(&kv, chosen(false)).await.unwrap();
    turn(&kv, ALICE, true, giver(&given, false)).await.unwrap();
    assert_eq!(store::load(&kv).await.unwrap(), chosen(true));
    assert_eq!(*given.lock(), vec![(ALICE, chosen(true))]);
    turn(&kv, ALICE, false, giver(&given, false)).await.unwrap();
    assert_eq!(store::load(&kv).await.unwrap(), chosen(false));
}

#[tokio::test]
async fn an_account_that_never_chose_starts_from_the_unchosen_settings() {
    let (kv, given) = (MemoryKv::default(), Mutex::default());
    turn(&kv, ALICE, true, giver(&given, false)).await.unwrap();
    let mut expected = VolunteerSettings::UNCHOSEN;
    expected.mode.enabled = true;
    assert_eq!(store::load(&kv).await.unwrap(), expected);
}

#[tokio::test]
async fn asking_for_what_is_already_so_changes_and_gives_nothing() {
    let (kv, given) = (MemoryKv::default(), Mutex::default());
    store::save(&kv, chosen(true)).await.unwrap();
    turn(&kv, ALICE, true, giver(&given, false)).await.unwrap();
    assert!(given.lock().is_empty());
}

#[tokio::test]
async fn a_session_that_cannot_take_it_is_reported() {
    let (kv, given) = (MemoryKv::default(), Mutex::default());
    let why = turn(&kv, ALICE, true, giver(&given, true))
        .await
        .unwrap_err();
    assert!(why.contains("not applied"), "{why}");
}

#[tokio::test]
async fn an_unreadable_choice_is_an_error_not_a_default() {
    let (kv, given) = (MemoryKv::default(), Mutex::default());
    kv.0.lock()
        .insert(store::VOLUNTEER_KEY.to_string(), b"not json".to_vec());
    assert!(turn(&kv, ALICE, true, giver(&given, false)).await.is_err());
    assert!(given.lock().is_empty());
}
