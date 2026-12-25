use citadel_internal_service_types::{PeerRelayConsent, VolunteerMode, VolunteerSettings};
use citadel_sdk::prelude::volunteer_relay::{ResourceLimit, VolunteerLimits};

use super::{load, save, VOLUNTEER_KEY};
use crate::kernel::apps::settings::AGENT_KEY_PREFIX;
use crate::kernel::conversations::kv::{ConversationKv, MemoryKv};

#[tokio::test]
async fn an_account_that_never_chose_is_not_volunteering() {
    let store = MemoryKv::default();
    assert_eq!(load(&store).await.unwrap(), VolunteerSettings::UNCHOSEN);
    const _: () = assert!(!VolunteerSettings::UNCHOSEN.mode.enabled, "opt-in");
}

#[tokio::test]
async fn a_saved_choice_is_read_back_under_the_agents_own_key() {
    let store = MemoryKv::default();
    let chosen = VolunteerSettings {
        mode: VolunteerMode {
            enabled: true,
            limits: VolunteerLimits::DEFAULTS,
            help_with_calls: true,
            ..VolunteerMode::OFF
        },
        relay_use: PeerRelayConsent::Never,
    };
    save(&store, chosen).await.unwrap();
    assert_eq!(load(&store).await.unwrap(), chosen);
    assert!(
        VOLUNTEER_KEY.starts_with(AGENT_KEY_PREFIX),
        "no window reads it raw"
    );
}

#[tokio::test]
async fn an_unreadable_value_is_an_error_not_a_default() {
    let store = MemoryKv::default();
    store
        .set(VOLUNTEER_KEY, b"{\"mode\":1}".to_vec())
        .await
        .unwrap();
    assert!(load(&store).await.is_err());
}

#[tokio::test]
async fn stored_limits_outside_the_cores_bounds_are_an_error_not_a_default() {
    let store = MemoryKv::default();
    let mut bad = VolunteerSettings::UNCHOSEN;
    bad.mode.limits.network.tunnels = ResourceLimit {
        total: 99,
        per_peer: 1,
    };
    let bytes = serde_json::to_vec(&bad).unwrap();
    store.set(VOLUNTEER_KEY, bytes).await.unwrap();
    let why = load(&store).await.unwrap_err();
    assert!(why.contains("99 tunnels in all"), "{why}");
}

/// A record as agent 0.15.37 writes it, before the VPN relay fields: VPN relay reads as off and
/// its limits as unlimited (docs/plans/vpn/08 §8.2, §8.4).
const RECORD_0_15_37: &str = r#"{"mode":{"enabled":true,"limits":{"network":{"bandwidth_kbps":{"total":5000,"per_peer":2000},"tunnels":{"total":4,"per_peer":4}}},"help_with_calls":true},"relay_use":"never"}"#;

#[tokio::test]
async fn a_record_from_before_vpn_relay_reads_as_off_and_unlimited() {
    let store = MemoryKv::default();
    store
        .set(VOLUNTEER_KEY, RECORD_0_15_37.as_bytes().to_vec())
        .await
        .unwrap();
    let read = load(&store).await.unwrap();
    assert!(read.mode.enabled && read.mode.help_with_calls);
    assert_eq!(read.mode.limits, VolunteerLimits::DEFAULTS);
    assert_eq!(read.relay_use, PeerRelayConsent::Never);
    assert!(!read.mode.vpn_relay);
    assert_eq!(
        read.mode.vpn_limits,
        citadel_sdk::prelude::volunteer_relay::VpnRelayLimits::UNLIMITED
    );
}
