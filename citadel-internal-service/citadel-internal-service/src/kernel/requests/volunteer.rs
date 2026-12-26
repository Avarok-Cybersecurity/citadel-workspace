//! `GetVolunteerSettings` and `SetVolunteerSettings`: an account's Volunteer Mode and consent on
//! this agent (kernel/volunteer), for the session's own windows only. A change is saved, then
//! given to the session at once.

use crate::kernel::conversations::kv::{ConversationKv, HostKv};
use crate::kernel::requests::HandledRequestResult;
use crate::kernel::volunteer::{apply, settings::node_settings, store};
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, VolunteerSettings, VolunteerSettingsFailure,
    VolunteerSettingsInfo,
};
use citadel_sdk::prelude::volunteer_relay::VolunteerLimits;
use citadel_sdk::prelude::Ratchet;
use futures::future::BoxFuture;
use uuid::Uuid;

pub async fn handle<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    uuid: Uuid,
    request: InternalServiceRequest,
) -> Option<HandledRequestResult> {
    let Some(cid) = request.session_cid() else {
        unreachable!("dispatched by variant")
    };
    let store = HostKv::account(this.host_io(), cid);
    let response = respond(&store, this.attached(cid, uuid), request, giving(this)).await;
    Some(HandledRequestResult { response, uuid })
}

/// Hands a saved choice to the account's session (`apply::give`).
pub(crate) fn giving<'a, T: IOInterface + Sync, R: Ratchet>(
    this: &'a CitadelWorkspaceService<T, R>,
) -> impl FnOnce(u64, VolunteerSettings) -> BoxFuture<'a, Result<(), String>> + 'a {
    move |cid, settings| {
        Box::pin(async move {
            apply::give(this, cid, settings)
                .await
                .map_err(|why| why.to_string())
        })
    }
}

/// The answer, for a caller that is or is not attached to the session the request names;
/// `give` hands a saved choice to the session.
pub(crate) async fn respond<'a>(
    store: &dyn ConversationKv,
    attached: bool,
    request: InternalServiceRequest,
    give: impl FnOnce(u64, VolunteerSettings) -> BoxFuture<'a, Result<(), String>>,
) -> InternalServiceResponse {
    let (request_id, cid, set) = match request {
        InternalServiceRequest::GetVolunteerSettings { request_id, cid } => (request_id, cid, None),
        InternalServiceRequest::SetVolunteerSettings {
            request_id,
            cid,
            settings,
        } => (request_id, cid, Some(settings)),
        _ => unreachable!("dispatched by variant"),
    };
    let failure = |message: String| {
        InternalServiceResponse::VolunteerSettingsFailure(VolunteerSettingsFailure {
            cid,
            request_id: Some(request_id),
            message,
        })
    };
    if !attached {
        return failure("The session is not this connection's".to_string());
    }
    if let Some(Err(why)) = set.map(node_settings) {
        return failure(format!("These limits cannot be used: {why}"));
    }
    let settled = match set {
        Some(settings) => match store::save(store, settings).await {
            Ok(()) => give(cid, settings)
                .await
                .map(|()| settings)
                .map_err(|why| format!("Saved, but not applied: {why}")),
            Err(why) => Err(format!("The setting was not saved: {why}")),
        },
        None => store::load(store).await,
    };
    match settled {
        Ok(settings) => InternalServiceResponse::VolunteerSettings(VolunteerSettingsInfo {
            cid,
            request_id: Some(request_id),
            settings,
            can_volunteer: true,
            pauses_in_background: apply::PAUSES_IN_BACKGROUND,
            defaults: VolunteerLimits::DEFAULTS,
            maxima: VolunteerLimits::MAXIMA,
        }),
        Err(why) => failure(why),
    }
}

#[cfg(test)]
#[path = "volunteer_tests.rs"]
mod tests;
