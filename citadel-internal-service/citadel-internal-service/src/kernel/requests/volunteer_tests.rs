//! The settings requests: an attached window reads and changes the choice, which is saved and
//! then given to the session; anyone else is refused and changes nothing.

use super::respond;
use crate::kernel::conversations::kv::MemoryKv;
use crate::kernel::requests::handle_request;
use crate::kernel::volunteer::store::{self, VOLUNTEER_KEY};
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::in_memory::InMemoryInterface;
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, PeerRelayConsent, VolunteerMode,
    VolunteerSettings,
};
use citadel_sdk::prelude::volunteer_relay::{ResourceLimit, VolunteerLimits};
use citadel_sdk::prelude::StackedRatchet;
use futures::future::BoxFuture;
use parking_lot::Mutex;
use uuid::Uuid;

const ALICE: u64 = 42;
const ON: VolunteerSettings = VolunteerSettings {
    mode: VolunteerMode {
        enabled: true,
        limits: VolunteerLimits::DEFAULTS,
        help_with_calls: false,
        ..VolunteerMode::OFF
    },
    relay_use: PeerRelayConsent::Never,
};

fn get() -> InternalServiceRequest {
    InternalServiceRequest::GetVolunteerSettings {
        request_id: Uuid::new_v4(),
        cid: ALICE,
    }
}

fn set(settings: VolunteerSettings) -> InternalServiceRequest {
    InternalServiceRequest::SetVolunteerSettings {
        request_id: Uuid::new_v4(),
        cid: ALICE,
        settings,
    }
}

fn settings(response: &InternalServiceResponse) -> Option<VolunteerSettings> {
    match response {
        InternalServiceResponse::VolunteerSettings(info) => Some(info.settings),
        _ => None,
    }
}

/// Records what was given to the session; `fails` makes giving fail.
fn giver<'a>(
    given: &'a Mutex<Vec<(u64, VolunteerSettings)>>,
    fails: bool,
) -> impl FnOnce(u64, VolunteerSettings) -> BoxFuture<'a, Result<(), String>> + 'a {
    move |cid, s| {
        given.lock().push((cid, s));
        Box::pin(async move {
            if fails {
                Err("no session".into())
            } else {
                Ok(())
            }
        })
    }
}

#[tokio::test]
async fn an_attached_window_turns_it_on_and_the_session_is_given_it() {
    let (store, given) = (MemoryKv::default(), Mutex::default());
    let unset = respond(&store, true, get(), giver(&given, false)).await;
    assert_eq!(
        settings(&unset),
        Some(VolunteerSettings::UNCHOSEN),
        "{unset:?}"
    );
    assert!(given.lock().is_empty(), "reading gives nothing");
    let saved = respond(&store, true, set(ON), giver(&given, false)).await;
    assert_eq!(settings(&saved), Some(ON), "{saved:?}");
    let InternalServiceResponse::VolunteerSettings(info) = &saved else {
        unreachable!()
    };
    assert_eq!(
        (info.defaults, info.maxima),
        (VolunteerLimits::DEFAULTS, VolunteerLimits::MAXIMA),
        "the window resets to, and bounds its inputs by, the core's own values"
    );
    assert_eq!(
        (info.can_volunteer, info.pauses_in_background),
        (true, false),
        "an installed agent forwards, and a background tab does not stop it"
    );
    assert_eq!(*given.lock(), vec![(ALICE, ON)]);
    assert_eq!(store::load(&store).await.unwrap(), ON, "kept in the store");
}

#[tokio::test]
async fn a_caller_not_attached_is_refused_and_nothing_is_saved_or_given() {
    let (store, given) = (MemoryKv::default(), Mutex::default());
    let refused = respond(&store, false, set(ON), giver(&given, false)).await;
    assert!(
        matches!(
            refused,
            InternalServiceResponse::VolunteerSettingsFailure(_)
        ),
        "{refused:?}"
    );
    assert!(store.0.lock().get(VOLUNTEER_KEY).is_none());
    assert!(given.lock().is_empty());
}

#[tokio::test]
async fn a_choice_the_session_could_not_take_is_a_failure_the_window_sees() {
    let (store, given) = (MemoryKv::default(), Mutex::default());
    let failed = respond(&store, true, set(ON), giver(&given, true)).await;
    assert!(
        matches!(failed, InternalServiceResponse::VolunteerSettingsFailure(_)),
        "{failed:?}"
    );
}

/// More bandwidth for any one peer than in all: the core's bounds, checked before anything is
/// saved, so the window is told and the stored choice is what it was.
#[tokio::test]
async fn limits_outside_the_cores_bounds_are_refused_and_nothing_is_saved_or_given() {
    let (store, given) = (MemoryKv::default(), Mutex::default());
    let mut bad = ON;
    bad.mode.limits.network.bandwidth_kbps = ResourceLimit {
        total: 1_000,
        per_peer: 2_000,
    };
    let refused = respond(&store, true, set(bad), giver(&given, false)).await;
    let InternalServiceResponse::VolunteerSettingsFailure(failure) = &refused else {
        panic!("{refused:?}")
    };
    assert!(
        failure.message.contains("2000 kbit/s a peer"),
        "{}",
        failure.message
    );
    assert!(store.0.lock().get(VOLUNTEER_KEY).is_none());
    assert!(given.lock().is_empty());
    let mut off = bad;
    off.mode.enabled = false;
    let refused = respond(&store, true, set(off), giver(&given, false)).await;
    assert!(
        matches!(
            refused,
            InternalServiceResponse::VolunteerSettingsFailure(_)
        ),
        "limits are checked while off too, so turning it on cannot fail later: {refused:?}"
    );
}

/// Through the real dispatcher: a cid with no mapped session is refused by the ownership gate
/// before the handler runs, and the refusal is an answer, not silence.
#[tokio::test]
async fn the_ownership_gate_answers_a_request_for_a_session_nobody_holds() {
    let transfers = tempfile::tempdir().expect("temp dir");
    let (_connector, svc): (
        _,
        CitadelWorkspaceService<InMemoryInterface, StackedRatchet>,
    ) = CitadelWorkspaceService::new_in_memory(
        crate::SERVER_RECONNECT,
        crate::BrowserTransferRoot::at(transfers.path().to_path_buf()),
        crate::kernel::requests::file::os_launcher_fake::recording(),
        citadel_sdk::prelude::CertVerification::SelfSignedAccepted,
        crate::tenant_host::for_tests(),
    );
    for request in [set(ON), get()] {
        let handled = handle_request(&svc, Uuid::new_v4(), request)
            .await
            .expect("answered");
        assert!(
            matches!(
                handled.response,
                InternalServiceResponse::VolunteerSettingsFailure(_)
            ),
            "{:?}",
            handled.response
        );
    }
}
