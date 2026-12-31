//! What the respond tests share: a context, the requests, and reading the answer.

use citadel_internal_service_types::vpn::{VpnAction, VpnFailureReason};
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, VpnSettings, VpnSupport, VpnView,
};
use uuid::Uuid;

use super::{respond, Context};
use crate::kernel::conversations::kv::MemoryKv;
use crate::kernel::vpn::address_seen::Wishes;
use crate::kernel::vpn::workspace_servers::WorkspaceServers;

pub(super) const ALICE: u64 = 42;
pub(super) const SERVER: &str = "server-key-digest";

const NOTHING: &WorkspaceServers = &WorkspaceServers {
    own: None,
    list: None,
};

pub(super) fn cx(store: &MemoryKv, support: VpnSupport) -> Context<'_> {
    Context {
        store,
        support,
        unfit: None,
        held: false,
        elsewhere: None,
        server: Some(SERVER),
        workspace_servers: &[5],
        people: &[],
        tunnel: None,
        advertised: NOTHING,
        unsaved: None,
        own_traffic: Wishes::default().now(ALICE),
    }
}

pub(super) fn get() -> InternalServiceRequest {
    InternalServiceRequest::GetVpnSettings {
        request_id: Uuid::new_v4(),
        cid: ALICE,
    }
}

pub(super) fn set(settings: VpnSettings) -> InternalServiceRequest {
    InternalServiceRequest::SetVpnSettings {
        request_id: Uuid::new_v4(),
        cid: ALICE,
        settings,
    }
}

pub(super) fn act(action: VpnAction) -> InternalServiceRequest {
    InternalServiceRequest::VpnAct {
        request_id: Uuid::new_v4(),
        cid: ALICE,
        action,
    }
}

pub(super) fn on() -> VpnSettings {
    VpnSettings {
        enabled: true,
        ..VpnSettings::unchosen()
    }
}

pub(super) async fn view(cx: Context<'_>, request: InternalServiceRequest) -> VpnView {
    match respond(cx, request).await {
        InternalServiceResponse::VpnSettings(view) => view,
        other => panic!("not a view: {other:?}"),
    }
}

pub(super) async fn refusal(cx: Context<'_>, request: InternalServiceRequest) -> VpnFailureReason {
    match respond(cx, request).await {
        InternalServiceResponse::VpnSettingsFailure(failure) => failure.reason,
        other => panic!("not refused: {other:?}"),
    }
}
