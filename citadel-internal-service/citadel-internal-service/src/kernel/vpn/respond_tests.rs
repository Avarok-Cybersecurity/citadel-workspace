use citadel_internal_service_types::vpn::{
    VpnAction, VpnFailureReason, VpnServerChoice, VpnState, VpnStuck,
};
use citadel_internal_service_types::{VpnSettings, VpnSupport};
use citadel_vpn_helper_client::TURN_VPN_OFF;

use super::test_support::{act, cx, get, on, refusal, set, view, ALICE, SERVER};
use super::Context;
use crate::kernel::conversations::kv::MemoryKv;

#[tokio::test]
async fn a_saved_choice_is_answered_with_the_view_and_read_back() {
    let store = MemoryKv::default();
    view(
        cx(&store, VpnSupport::Ready),
        act(VpnAction::AgreeWorkspace),
    )
    .await;
    let saved = view(cx(&store, VpnSupport::Ready), set(on())).await;
    assert_eq!((saved.cid, saved.settings.clone()), (ALICE, on()));
    assert_eq!(saved.support, VpnSupport::Ready);
    assert_eq!(saved.status.state, VpnState::Off, "no tunnel runs yet");
    assert_eq!(
        view(cx(&store, VpnSupport::Ready), get()).await.settings,
        on()
    );
}

#[tokio::test]
async fn a_hold_left_by_an_ended_tunnel_reads_as_blocked() {
    let store = MemoryKv::default();
    let held = Context {
        held: true,
        ..cx(&store, VpnSupport::Ready)
    };
    assert_eq!(view(held, get()).await.status.state, VpnState::Blocked);
}

#[tokio::test]
async fn a_linux_that_cannot_run_a_tunnel_is_named_and_nothing_is_stored() {
    let store = MemoryKv::default();
    let old = VpnFailureReason::LinuxTooOld {
        major: 4,
        minor: 18,
    };
    let there = || Context {
        unfit: Some(old),
        ..cx(&store, VpnSupport::Ready)
    };
    view(there(), act(VpnAction::AgreeWorkspace)).await;
    assert_eq!(refusal(there(), set(on())).await, old);
    assert!(!view(there(), get()).await.settings.enabled);
    view(cx(&store, VpnSupport::Ready), set(on())).await;
}

#[tokio::test]
async fn turning_vpn_on_without_a_device_is_refused_and_nothing_is_stored() {
    for (support, reason) in [
        (VpnSupport::NoDevice, VpnFailureReason::NoDevice),
        (VpnSupport::NeedsHelper, VpnFailureReason::NeedsHelper),
        (VpnSupport::NeedsPackage, VpnFailureReason::NeedsPackage),
        (
            VpnSupport::HelperOutdated {
                helper: 1,
                agent: 2,
            },
            VpnFailureReason::NeedsHelper,
        ),
        (VpnSupport::HelperInUse, VpnFailureReason::HelperInUse),
        (
            VpnSupport::HelperRecoveryFailed {
                at: VpnStuck::Rules,
            },
            VpnFailureReason::HelperRecoveryFailed {
                at: VpnStuck::Rules,
            },
        ),
    ] {
        let store = MemoryKv::default();
        assert_eq!(refusal(cx(&store, support), set(on())).await, reason);
        let read = view(cx(&store, support), get()).await;
        assert_eq!(read.settings, VpnSettings::unchosen());
    }
}

#[tokio::test]
async fn choices_made_while_off_are_stored_without_a_device() {
    let store = MemoryKv::default();
    let off = VpnSettings {
        block_when_dropped: false,
        ..VpnSettings::unchosen()
    };
    let saved = view(cx(&store, VpnSupport::NeedsHelper), set(off.clone())).await;
    assert_eq!(saved.settings, off);
}

#[tokio::test]
async fn a_person_is_chosen_only_after_the_agent_recorded_the_agreement() {
    let store = MemoryKv::default();
    let person = VpnSettings {
        server: VpnServerChoice::Person { cid: 9 },
        ..VpnSettings::unchosen()
    };
    let sam = [crate::kernel::vpn::people::PersonOffer {
        cid: 9,
        name: "sam".into(),
        terms: crate::kernel::vpn::people::Terms {
            identity: "ab".into(),
            records: citadel_sdk::vpn::citadel_vpn::Records::Counts,
        },
        states: citadel_sdk::vpn::citadel_vpn::RecordsOffer {
            on: false,
            days: 30,
        },
    }];
    let ready = || Context {
        people: &sam,
        ..cx(&store, VpnSupport::Ready)
    };
    assert_eq!(
        refusal(ready(), set(person.clone())).await,
        VpnFailureReason::NoConsent
    );
    view(
        ready(),
        act(VpnAction::AgreePerson {
            cid: 9,
            identity: sam[0].terms.identity.clone(),
            records: citadel_internal_service_types::vpn::VpnRecords::Counts,
        }),
    )
    .await;
    assert_eq!(view(ready(), set(person.clone())).await.settings, person);
    view(ready(), act(VpnAction::WithdrawPerson { cid: 9 })).await;
    assert_eq!(
        refusal(ready(), set(person)).await,
        VpnFailureReason::NoConsent
    );
}

#[tokio::test]
async fn the_workspace_agreement_is_bound_to_the_server_the_agent_holds() {
    let store = MemoryKv::default();
    let ready = cx(&store, VpnSupport::Ready);
    assert!(!view(ready, get()).await.workspace_agreed);
    assert!(
        view(
            cx(&store, VpnSupport::Ready),
            act(VpnAction::AgreeWorkspace)
        )
        .await
        .workspace_agreed
    );
    let elsewhere = Context {
        server: Some("another-server"),
        ..cx(&store, VpnSupport::Ready)
    };
    assert!(!view(elsewhere, get()).await.workspace_agreed);
    let unheld = Context {
        server: None,
        ..cx(&store, VpnSupport::Ready)
    };
    assert_eq!(
        refusal(unheld, act(VpnAction::AgreeWorkspace)).await,
        VpnFailureReason::Unavailable
    );
    let withdrawn = view(
        cx(&store, VpnSupport::Ready),
        act(VpnAction::WithdrawWorkspace),
    )
    .await;
    assert!(!withdrawn.workspace_agreed);
}

#[tokio::test]
async fn a_new_server_is_acknowledged_only_under_an_agreement() {
    let store = MemoryKv::default();
    assert_eq!(
        refusal(
            cx(&store, VpnSupport::Ready),
            act(VpnAction::AcknowledgeNewServer { cid: 7 })
        )
        .await,
        VpnFailureReason::NoConsent
    );
    view(
        cx(&store, VpnSupport::Ready),
        act(VpnAction::AgreeWorkspace),
    )
    .await;
    view(
        cx(&store, VpnSupport::Ready),
        act(VpnAction::AcknowledgeNewServer { cid: 7 }),
    )
    .await;
    let consents = crate::kernel::vpn::consents::load(&store).await.unwrap();
    assert!(!consents.new_since_agreed(SERVER, 7));
    assert!(
        !consents.new_since_agreed(SERVER, 5),
        "shown when it agreed"
    );
    assert!(consents.new_since_agreed(SERVER, 8));
}

#[path = "respond_offered_tests.rs"]
mod offered;
#[path = "respond_tunnel_tests.rs"]
mod tunnel;

/// The page names the command from here, so it never names one this agent does not have.
#[tokio::test]
async fn linux_names_the_command_that_turns_it_off_and_no_other_system_does() {
    let store = MemoryKv::default();
    let said = view(cx(&store, VpnSupport::Ready), get()).await;
    let there = cfg!(target_os = "linux").then(|| TURN_VPN_OFF.to_owned());
    assert_eq!(said.turn_off_command, there);
}
