//! `NoticeNetworkUsage` and `NoticeSetVolunteering`: the menu-bar app's network row and its
//! Volunteer Mode switch, on the notice plane (requests/notices gates both by the launch token).
//!
//! Volunteer Mode stays each account's own choice. The switch changes every signed-in account's
//! stored choice exactly as that account's window does (requests/volunteer `respond`: the same
//! checks, save and hand-over to the session), keeping its limits and the rest as they were.

use crate::kernel::conversations::kv::{ConversationKv, HostKv};
use crate::kernel::requests::volunteer::{giving, respond};
use crate::kernel::volunteer::store;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, NetworkUsage, NoticeFailure, TrafficBytes,
    VolunteerMode, VolunteerSettings,
};
use citadel_sdk::prelude::{ByteCount, NodeTrafficSnapshot, Ratchet};
use futures::future::BoxFuture;
use uuid::Uuid;

/// This agent's own traffic, every class of it, and what it forwarded for others.
pub(crate) fn usage_of(traffic: &NodeTrafficSnapshot) -> (TrafficBytes, TrafficBytes) {
    let own = [
        traffic.direct,
        traffic.turn,
        traffic.peer_relay,
        traffic.relayed_p2p,
        traffic.client_server,
        traffic.group_broadcast,
    ];
    let personal = own
        .iter()
        .fold(TrafficBytes::default(), |sum, class| TrafficBytes {
            sent: sum.sent.saturating_add(class.tx),
            received: sum.received.saturating_add(class.rx),
        });
    (personal, bytes(traffic.volunteer_forwarded))
}

fn bytes(count: ByteCount) -> TrafficBytes {
    TrafficBytes {
        sent: count.tx,
        received: count.rx,
    }
}

/// Turns the account's Volunteer Mode on or off, as its own window would; nothing else changes.
pub(crate) async fn turn<'a>(
    store: &dyn ConversationKv,
    cid: u64,
    enabled: bool,
    give: impl FnOnce(u64, VolunteerSettings) -> BoxFuture<'a, Result<(), String>>,
) -> Result<(), String> {
    let held = store::load(store).await?;
    if held.mode.enabled == enabled {
        return Ok(());
    }
    let settings = VolunteerSettings {
        mode: VolunteerMode {
            enabled,
            ..held.mode
        },
        ..held
    };
    let request = InternalServiceRequest::SetVolunteerSettings {
        request_id: Uuid::nil(),
        cid,
        settings,
    };
    match respond(store, true, request, give).await {
        InternalServiceResponse::VolunteerSettings(_) => Ok(()),
        InternalServiceResponse::VolunteerSettingsFailure(failure) => Err(failure.message),
        other => Err(format!("unexpected answer: {other:?}")),
    }
}

/// The answer to either request; `set` is what `NoticeSetVolunteering` asked for.
pub(crate) async fn answer<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    request_id: Uuid,
    set: Option<bool>,
) -> InternalServiceResponse {
    let mut signed_in: Vec<u64> = this.server_connection_map.read().keys().copied().collect();
    signed_in.sort_unstable();
    let failure = |message: String| {
        InternalServiceResponse::NoticeFailure(NoticeFailure {
            cid: 0,
            message,
            request_id: Some(request_id),
        })
    };
    let mut volunteering: u32 = 0;
    for cid in &signed_in {
        let store = HostKv::account(this.host_io(), *cid);
        if let Some(enabled) = set {
            if let Err(why) = turn(&store, *cid, enabled, giving(this)).await {
                return failure(format!("Volunteer Mode was not changed for {cid}: {why}"));
            }
        }
        match store::load(&store).await {
            Ok(held) => volunteering += u32::from(held.mode.enabled),
            Err(why) => {
                return failure(format!("Volunteer Mode could not be read for {cid}: {why}"))
            }
        }
    }
    let (personal, relay) = usage_of(&this.remote().traffic());
    InternalServiceResponse::NoticeNetworkUsage(NetworkUsage {
        cid: 0,
        request_id: Some(request_id),
        personal,
        relay,
        signed_in: u32::try_from(signed_in.len()).unwrap_or(u32::MAX),
        volunteering,
    })
}

#[cfg(test)]
#[path = "tray_network_tests.rs"]
mod tests;
