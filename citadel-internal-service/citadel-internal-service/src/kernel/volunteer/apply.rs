//! Gives a session the settings its account chose: when it signs in, and when the choice changes.
//! A session that never had them takes no part, so a failure here leaves it as it was.

use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{InternalServiceResponse, VolunteerSettings};
use citadel_sdk::logging::{debug, info, warn};
use citadel_sdk::prelude::{NetworkError, ProtocolRemoteExt, Ratchet};

use super::{events::tunnel_event, settings::node_settings, store};
use crate::kernel::conversations::kv::HostKv;
use crate::kernel::negotiation;
use crate::kernel::session_route::SessionRoute;
use crate::kernel::CitadelWorkspaceService;
use crate::telemetry::{TelemetryMetric, VolunteerRelayReport};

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
    // Only the unattended exit's session serves: an account a window signs in to never does.
    #[cfg(feature = "vpn")]
    let serves_exit = crate::kernel::vpn::unattended::runs_exit(this, cid);
    #[cfg(not(feature = "vpn"))]
    let serves_exit = false;
    let roles = negotiation::roles(&node.volunteer, serves_exit);
    this.remote().set_volunteer_relay(cid, node, None).await?;
    if let Some(conn) = this.server_connection_map.write().get_mut(&cid) {
        conn.hellos.set_roles(roles);
    }
    Ok(())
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

/// The SDK's report of the session's relaying: told to its windows when it is about this node's
/// own forwarding, and kept in the session's opt-in telemetry when it is about an attempt of its
/// own through a volunteer.
pub(crate) fn report<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    notice: &citadel_sdk::prelude::VolunteerNotice,
) {
    if let (Some(uplink), Some(attempt)) = (
        this.telemetry.as_ref(),
        VolunteerRelayReport::of(&notice.report),
    ) {
        let (cid, target) = (notice.session_cid, attempt.target);
        let kept = uplink.collector().capture_metric(
            cid,
            target,
            TelemetryMetric::VolunteerRelay(attempt),
        );
        debug!(target: "citadel", "[Volunteer] {cid}: an attempt to {target} ended; telemetry kept it: {kept}");
    }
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
