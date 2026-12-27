use citadel_internal_service_types::vpn::{
    VpnFailureReason, VpnNetwork, VpnSendThrough, VpnServerChoice, VpnSettings,
};

use super::*;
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

/// Control: save it as a new choice, and the server and the networks chosen are gone with it.
#[tokio::test]
async fn turned_off_from_outside_every_other_choice_is_kept() {
    let store = MemoryKv::default();
    let on = VpnSettings {
        enabled: true,
        ..only(vec![net("10.1.0.0", 16)])
    };
    save(&store, &on, &Consents::default()).await.unwrap();
    turn_off(&store).await.unwrap();
    let off = VpnSettings {
        enabled: false,
        ..on
    };
    assert_eq!(load(&store).await, Ok(off));
}

const TURNED_OFF: Known = Known {
    tunnel: 7,
    turned_off: true,
};

#[tokio::test]
async fn the_note_for_all_accounts_stands_until_a_person_turns_vpn_on() {
    let (agent, account) = (MemoryKv::default(), MemoryKv::default());
    assert_eq!(is_off_for_all(&agent).await, Ok(false));
    know(&agent, TURNED_OFF, true).await.unwrap();
    assert_eq!(is_off_for_all(&agent).await, Ok(true));
    turned_on(&agent, &account).await.unwrap();
    assert_eq!(is_off_for_all(&agent).await, Ok(false));
}

/// The helper was not told that it is known, and says it again to the next start.
/// Controls: compare nothing, and it is announced twice; compare the number alone, and a turn-off
/// after a block that ran out is lost.
#[tokio::test]
async fn an_end_is_known_after_a_restart_and_only_that_one() {
    let (agent, account) = (MemoryKv::default(), MemoryKv::default());
    let ran_out = Known {
        turned_off: false,
        ..TURNED_OFF
    };
    assert_eq!(is_known(&agent, ran_out).await, Ok(false));
    know(&agent, ran_out, false).await.unwrap();
    assert_eq!(is_known(&agent, ran_out).await, Ok(true));
    assert_eq!(
        is_known(&agent, TURNED_OFF).await,
        Ok(false),
        "the person's"
    );
    let newer = Known {
        tunnel: 8,
        ..ran_out
    };
    assert_eq!(is_known(&agent, newer).await, Ok(false));
    turned_on(&agent, &account).await.unwrap();
    assert_eq!(is_known(&agent, ran_out).await, Ok(false));
}

#[tokio::test]
async fn after_another_key_the_account_waits_for_the_person_also_after_a_restart() {
    let (agent, account) = (MemoryKv::default(), MemoryKv::default());
    assert_eq!(is_key_changed(&account).await, Ok(false));
    key_changed(&account).await.unwrap();
    assert_eq!(is_key_changed(&account).await, Ok(true));
    turned_on(&agent, &account).await.unwrap();
    assert_eq!(is_key_changed(&account).await, Ok(false));
}

/// The agent ends between hearing of the turn-off and an account's sign-in: only the stores are
/// left. Control: read the note without saving the choice, and the account is on again once
/// another account turns VPN on.
#[tokio::test]
async fn an_account_that_signs_in_after_a_restart_is_off_until_a_person_turns_it_on() {
    let (agent, account) = (MemoryKv::default(), MemoryKv::default());
    let on = VpnSettings {
        enabled: true,
        ..only(vec![net("10.1.0.0", 16)])
    };
    save(&account, &on, &Consents::default()).await.unwrap();
    assert_eq!(keep_off(&agent, &account).await, Ok(false));
    assert!(
        load(&account).await.unwrap().enabled,
        "nothing was turned off"
    );

    know(&agent, TURNED_OFF, true).await.unwrap();
    assert_eq!(keep_off(&agent, &account).await, Ok(true));
    turned_on(&agent, &MemoryKv::default()).await.unwrap();
    assert_eq!(keep_off(&agent, &account).await, Ok(false));
    assert!(!load(&account).await.unwrap().enabled);
}

/// Control: name one without the prefix, and a window may clear it, or read who was away.
#[test]
fn no_window_may_read_or_write_what_is_noted_here() {
    for key in [VPN_KEY, OFF_FOR_ALL, LAST_END, UNTOLD, KEY_CHANGED] {
        assert!(key.starts_with(AGENT_KEY_PREFIX), "{key}");
    }
}
