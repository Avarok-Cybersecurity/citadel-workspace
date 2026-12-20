//! Gives a session the settings its account chose: when it signs in, and when the choice changes.
//! A session that never had them takes no part, so a failure here leaves it as it was.

use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{InternalServiceResponse, VolunteerSettings};
use citadel_sdk::logging::{info, warn};
use citadel_sdk::prelude::{NetworkError, ProtocolRemoteExt, Ratchet};

use super::{events::tunnel_event, settings::node_settings, store};
use crate::kernel::conversations::kv::HostKv;
use crate::kernel::session_route::SessionRoute;
use crate::kernel::CitadelWorkspaceService;

/// Whether this agent's forwarding stops while its tab is in the background. An in-page agent
/// forwards over its browser's WebRTC routes (citadel_proto's pair service runs on wasm too), but
/// only as a forwarder, and only while the browser lets its tab run.
pub(crate) const PAUSES_IN_BACKGROUND: bool = cfg!(target_family = "wasm");

pub(crate) async fn give<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    settings: VolunteerSettings,
) -> Result<(), NetworkError> {
    let node = node_settings(settings).map_err(|why| NetworkError::msg(why.to_string()))?;
    this.remote().set_volunteer_relay(cid, node, None).await
}

/// After a sign-in: the account's stored choice, given to its new session.
pub(crate) fn on_sign_in<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
) {
    let this = this.clone();
    drop(crate::rt::spawn(async move {
        let store = HostKv::account(this.host_io(), cid);
        let settings = match store::load(&store).await {
            Ok(settings) => settings,
            Err(why) => {
                warn!(target: "citadel", "[Volunteer] {cid}: the choice could not be read ({why}); the session takes no part");
                return;
            }
        };
        match give(&this, cid, settings).await {
            Ok(()) => {
                info!(target: "citadel", "[Volunteer] {cid}: volunteering {}", settings.mode.enabled)
            }
            Err(why) => {
                warn!(target: "citadel", "[Volunteer] {cid}: the settings were not given: {why}")
            }
        }
    }));
}

/// The SDK's report of the session's relaying, told to its windows when it is about this node's
/// own forwarding.
pub(crate) fn report<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    notice: &citadel_sdk::prelude::VolunteerNotice,
) {
    let Some(event) = tunnel_event(&notice.report) else {
        return;
    };
    let cid = notice.session_cid;
    let subscribers = {
        let lock = this.server_connection_map.read();
        lock.get(&cid).map(|conn| conn.subscribers.clone())
    };
    let Some(subscribers) = subscribers else {
        return;
    };
    let told = InternalServiceResponse::VolunteerTunnelNotification(
        citadel_internal_service_types::VolunteerTunnelNotification {
            cid,
            request_id: None,
            event,
        },
    );
    let _ = SessionRoute::new(subscribers, this.tx_to_localhost_clients.clone()).send(told);
}
