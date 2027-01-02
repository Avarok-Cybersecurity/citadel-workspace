//! What every window of an account is told of its VPN by itself.

use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{InternalServiceResponse, VpnSupport};
use citadel_sdk::prelude::Ratchet;
use tokio::sync::watch;

use super::respond::{current, Context};
use super::tunnel::ask::TunnelStatus;
use crate::kernel::conversations::kv::HostKv;
use crate::kernel::session_route::SessionRoute;
use crate::kernel::CitadelWorkspaceService;

/// Sends each change of the tunnel to every window of account `cid`, whichever session it has
/// then, until the tunnel ends.
pub(crate) async fn tell_changes<T: IOInterface + Sync, R: Ratchet>(
    this: CitadelWorkspaceService<T, R>,
    cid: u64,
    mut status: watch::Receiver<TunnelStatus>,
) {
    while status.changed().await.is_ok() {
        let tunnel = status.borrow_and_update().clone();
        tell_of(&this, cid, Some(tunnel)).await;
    }
}

/// Tells them where something else changed, if account `cid` has a tunnel.
pub(crate) async fn tell<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
) {
    if let Some(tunnel) = super::drive::tunnel_status(this, cid) {
        tell_of(this, cid, Some(tunnel)).await;
    }
}

/// Tells them who offers this account a server now, whether it has a tunnel or none.
pub(crate) async fn tell_offered<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
) {
    tell_of(this, cid, super::drive::tunnel_status(this, cid)).await;
}

/// Tells every signed-in account's windows, where something changed for this computer's person.
pub(crate) async fn tell_everyone<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
) {
    let accounts: Vec<u64> = this.server_connection_map.read().keys().copied().collect();
    for cid in accounts {
        tell_offered(this, cid).await;
    }
}

async fn tell_of<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    tunnel: Option<TunnelStatus>,
) {
    let store = HostKv::account(this.host_io(), cid);
    let people = super::people::offering(this, cid).await;
    let session = this.server_connection_map.read().get(&cid).map(|conn| {
        (
            conn.subscribers.clone(),
            conn.vpn_servers.clone(),
            super::drive::server_key(conn),
        )
    });
    // Signed out: no window shows the account, and the next one to asks for its view.
    let Some((subscribers, advertised, key)) = session else {
        return;
    };
    let workspace_servers = advertised.cids();
    // A tunnel runs only over a helper that was ready.
    let reading = match &tunnel {
        Some(_) => None,
        None => Some(crate::kernel::requests::vpn_reading(this, cid).await),
    };
    let cx = Context {
        store: &store,
        support: reading.map_or(VpnSupport::Ready, |reading| reading.support),
        unfit: reading.and_then(|reading| reading.unfit),
        held: reading.is_some_and(|reading| reading.held),
        elsewhere: None,
        server: key.as_deref(),
        workspace_servers: &workspace_servers,
        people: &people,
        tunnel,
        advertised: &advertised,
        unsaved: this.vpn_block.unsaved.of(cid),
        own_traffic: this.vpn_block.wishes.now(cid),
    };
    let route = SessionRoute::new(subscribers, this.tx_to_localhost_clients.clone());
    match current(cx, cid).await {
        Ok(view) => {
            route.send(InternalServiceResponse::VpnNotification(view));
        }
        Err(why) => log::warn!(target: "citadel", "[VPN] no view for {cid}: {why:?}"),
    }
}
