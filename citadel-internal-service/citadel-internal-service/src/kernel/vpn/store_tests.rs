use citadel_internal_service_types::vpn::{
    VpnFailureReason, VpnNetwork, VpnSendThrough, VpnServerChoice, VpnSettings,
};

use super::{check, load, save, StoreError, VPN_KEY};
use crate::kernel::apps::settings::AGENT_KEY_PREFIX;
use crate::kernel::conversations::kv::{ConversationKv, MemoryKv};
use crate::kernel::vpn::consents::{agree_person, Consents};

fn net(addr: &str, prefix: u8) -> VpnNetwork {
    VpnNetwork {
        addr: addr.parse().unwrap(),
        prefix,
    }
}

fn only(networks: Vec<VpnNetwork>) -> VpnSettings {
    VpnSettings {
        send_through: VpnSendThrough::OnlyNetworks(networks),
        ..VpnSettings::unchosen()
    }
}

#[tokio::test]
async fn an_account_that_never_chose_is_off_with_the_kill_switch_on() {
    let unchosen = load(&MemoryKv::default()).await.unwrap();
    assert_eq!(unchosen, VpnSettings::unchosen());
    assert!(!unchosen.enabled && unchosen.block_when_dropped);
}

#[tokio::test]
async fn a_saved_choice_is_read_back_under_the_agents_own_key() {
    let store = MemoryKv::default();
    let chosen = VpnSettings {
        block_when_dropped: false,
        ..only(vec![net("10.1.0.0", 16), net("fd00::", 8)])
    };
    save(&store, &chosen, &Consents::default()).await.unwrap();
    assert_eq!(load(&store).await.unwrap(), chosen);
    assert!(
        VPN_KEY.starts_with(AGENT_KEY_PREFIX),
        "no window reads it raw"
    );
}

#[test]
fn a_network_with_host_bits_or_an_impossible_prefix_is_refused() {
    for bad in [net("10.1.0.1", 16), net("10.0.0.0", 33), net("fd00::1", 64)] {
        assert_eq!(
            check(&only(vec![bad]), &Consents::default()),
            Err(VpnFailureReason::BadNetwork)
        );
    }
    assert_eq!(
        check(&only(vec![]), &Consents::default()),
        Err(VpnFailureReason::BadNetwork)
    );
    assert_eq!(
        check(&only(vec![net("10.1.2.3", 32)]), &Consents::default()),
        Ok(())
    );
}

#[test]
fn a_person_is_chosen_only_with_consent_to_them() {
    let settings = VpnSettings {
        server: VpnServerChoice::Person { cid: 9 },
        ..VpnSettings::unchosen()
    };
    let none = Consents::default();
    assert_eq!(check(&settings, &none), Err(VpnFailureReason::NoConsent));
    assert_eq!(check(&settings, &agree_person(none, 9)), Ok(()));
}

#[tokio::test]
async fn a_refused_choice_is_not_stored() {
    let store = MemoryKv::default();
    let refused = save(
        &store,
        &only(vec![net("10.1.0.1", 16)]),
        &Consents::default(),
    )
    .await;
    assert_eq!(
        refused,
        Err(StoreError::Refused(VpnFailureReason::BadNetwork))
    );
    assert_eq!(store.get(VPN_KEY).await.unwrap(), None);
}

#[tokio::test]
async fn an_unreadable_stored_value_is_an_error_not_a_default() {
    let store = MemoryKv::default();
    store.set(VPN_KEY, b"not json".to_vec()).await.unwrap();
    assert!(matches!(load(&store).await, Err(StoreError::Io(_))));
}
