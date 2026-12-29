//! Automatic is saved on only when a tunnel could act on it: the workspace agreed to, and one of
//! its offered servers shown when it was.

use citadel_internal_service_types::vpn::{VpnAction, VpnFailureReason};
use citadel_internal_service_types::VpnSupport;

use super::test_support::{act, cx, on, refusal, set, view};
use super::Context;
use crate::kernel::conversations::kv::MemoryKv;

#[tokio::test]
async fn automatic_before_the_workspace_is_agreed_to_is_refused_for_consent() {
    let store = MemoryKv::default();
    assert_eq!(
        refusal(cx(&store, VpnSupport::Ready), set(on())).await,
        VpnFailureReason::NoConsent
    );
    view(
        cx(&store, VpnSupport::Ready),
        act(VpnAction::AgreeWorkspace),
    )
    .await;
    assert_eq!(
        view(cx(&store, VpnSupport::Ready), set(on()))
            .await
            .settings,
        on()
    );
}

#[tokio::test]
async fn automatic_with_only_servers_new_since_the_agreement_is_refused_as_not_offered() {
    let store = MemoryKv::default();
    // Agreed while server 5 was the one shown.
    view(
        cx(&store, VpnSupport::Ready),
        act(VpnAction::AgreeWorkspace),
    )
    .await;
    let only_new = || Context {
        workspace_servers: &[8],
        ..cx(&store, VpnSupport::Ready)
    };
    assert_eq!(
        refusal(only_new(), set(on())).await,
        VpnFailureReason::NotOffered
    );
    view(only_new(), act(VpnAction::AcknowledgeNewServer { cid: 8 })).await;
    assert_eq!(view(only_new(), set(on())).await.settings, on());
}

#[tokio::test]
async fn turning_automatic_off_needs_nothing() {
    let store = MemoryKv::default();
    let off = citadel_internal_service_types::VpnSettings {
        enabled: false,
        ..on()
    };
    assert_eq!(
        view(cx(&store, VpnSupport::Ready), set(off.clone()))
            .await
            .settings,
        off
    );
}
