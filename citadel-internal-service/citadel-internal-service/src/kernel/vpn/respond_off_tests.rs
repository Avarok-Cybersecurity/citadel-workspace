//! What a page is told of a turn-off that is not saved.

use citadel_internal_service_types::{InternalServiceResponse, VpnSettings, VpnSupport};
use uuid::Uuid;

use super::test_support::{act, cx, get, on, set, view, ALICE};
use super::Context;
use crate::kernel::conversations::kv::{ConversationKv, MemoryKv};
use crate::kernel::vpn::off::{answer, Lasts};
use crate::kernel::vpn::store::VPN_KEY;
use citadel_internal_service_types::vpn::VpnAction;

/// A store that says VPN is on.
async fn says_on() -> MemoryKv {
    let store = MemoryKv::default();
    let agree = act(VpnAction::AgreeWorkspace);
    view(cx(&store, VpnSupport::Ready), agree).await;
    view(cx(&store, VpnSupport::Ready), set(on())).await;
    store
}

#[tokio::test]
async fn vpn_that_is_off_reads_as_off_whatever_is_saved() {
    let store = says_on().await;
    for (unsaved, off, may_come_back) in [
        (None, false, false),
        (Some(Lasts::WithTheHelper), true, false),
        (Some(Lasts::WhileThisAgentRuns), true, true),
    ] {
        let there = Context {
            unsaved,
            ..cx(&store, VpnSupport::Ready)
        };
        let said = view(there, get()).await;
        assert_eq!(!said.settings.enabled, off, "{unsaved:?}");
        assert_eq!(said.may_come_back, may_come_back, "{unsaved:?}");
    }
}

#[tokio::test]
async fn an_off_is_answered_with_a_view_also_from_a_store_that_cannot_be_read() {
    let store = says_on().await;
    let asked = VpnSettings {
        enabled: false,
        local_network: !on().local_network,
        ..on()
    };
    let nowhere = Some(Lasts::WhileThisAgentRuns);
    for (readable, unsaved, local_network) in [
        (true, None, on().local_network),
        (true, nowhere, on().local_network),
        (false, nowhere, asked.local_network),
    ] {
        if !readable {
            store.set(VPN_KEY, b"?".to_vec()).await.unwrap();
        }
        let there = Context {
            unsaved,
            ..cx(&store, VpnSupport::Ready)
        };
        let id = Uuid::new_v4();
        let said = match answer(there, ALICE, id, &asked).await {
            InternalServiceResponse::VpnSettings(view) => view,
            other => panic!("not a view: {other:?}"),
        };
        assert!(!said.settings.enabled, "{unsaved:?}");
        assert_eq!(said.may_come_back, unsaved.is_some());
        assert_eq!(said.settings.local_network, local_network, "{readable}");
        assert_eq!(said.request_id, Some(id));
    }
}
