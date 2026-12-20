use citadel_internal_service_types::{
    PeerRelayConsent, VolunteerBandwidth, VolunteerMode, VolunteerSettings,
};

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
            bandwidth: VolunteerBandwidth::Mbit20,
            help_with_calls: true,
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
