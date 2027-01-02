//! Putting a newly opened link into a session's entry: one path for the reconnect and for
//! a sign-in that takes a reconnect over, so both leave the entry, its reader and the UI in
//! the same state.

use super::report::{logged, notify};
use super::{LinkState, LOG_TARGET};
use crate::kernel::session_route::SessionRoute;
use crate::kernel::supervisor::{LinkStatus, Signal};
use crate::kernel::{c2s_reader, create_client_server_remote, CitadelWorkspaceService, Connection};
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{InternalServiceResponse, ServerReconnected};
use citadel_sdk::logging::{info, warn};
use citadel_sdk::prelude::{
    CitadelClientServerConnection, ProtocolRemoteTargetExt, Ratchet, ServerId,
    SessionSecuritySettings,
};
use std::sync::Arc;
use uuid::Uuid;

/// The session's server is the one the new link's sign-in named, or none if it named none. The
/// VPN servers are one workspace's: they go with the id they were accepted under.
fn names_server<R: Ratchet>(cid: u64, conn: &mut Connection<R>, server: Option<ServerId>) {
    if conn.resumes_under == server {
        return;
    }
    if conn.resumes_under.is_some() && server.is_some() {
        warn!(target: LOG_TARGET, "[Reconnect] {cid}: the server names another identity than before");
    }
    conn.resumes_under = server;
    #[cfg(feature = "vpn")]
    {
        conn.vpn_servers = Default::default();
    }
}

/// Install `connected` into `cid`'s entry if `admit` accepts it, under the map lock;
/// `admit` may also update the entry (a sign-in re-points its owner). The entry keeps its
/// subscribers and its groups (the server prompts the rejoins into this same entry);
/// peers were cleared when the link dropped. Returns whether it was installed: a link
/// nobody admits is closed, since the session it opened has no owner.
pub(super) async fn put_link<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    connected: CitadelClientServerConnection<R>,
    settings: SessionSecuritySettings,
    connect_request_id: Uuid,
    admit: impl FnOnce(&mut Connection<R>) -> bool,
) -> bool {
    #[cfg(feature = "vpn")]
    crate::kernel::vpn::standings::ask_anew(this, cid);
    let says = crate::kernel::negotiation::session_says(&this.server_connection_map, cid);
    // The server's current policy, never the one the dropped link signed in under: it alone
    // decides whether VPN traffic may ride our relays (kernel/datagram_pair_io).
    let server_policy = connected.path_policy.clone();
    let server = connected.server_id;
    let opened = crate::kernel::sign_in::open(connected, &says);
    let (sink, stream, handle, server_hello, datagrams) = match opened {
        Ok(opened) => opened,
        Err(err) => {
            logged(cid, "opening the new link", Err(err));
            return false;
        }
    };
    let remote = create_client_server_remote(stream.vconn_type, this.remote().clone(), settings);
    let instance = sink.channel_id();
    let installed = {
        let mut lock = this.server_connection_map.write();
        match lock.get_mut(&cid) {
            Some(conn) => admit(conn).then(|| {
                conn.sink_to_server = Arc::new(tokio::sync::Mutex::new(sink));
                conn.instance = instance;
                conn.client_server_remote = remote.clone();
                conn.sign_in.handle = handle;
                conn.hellos.server_link(server_hello);
                conn.server_datagrams(datagrams);
                conn.server_policy = server_policy;
                names_server(cid, conn, server);
                conn.link = LinkState::Up;
                conn.heal.installed();
                conn.handoff.taken_over().settled();
                conn.subscribers.clone()
            }),
            None => None,
        }
    };
    let Some(subscribers) = installed else {
        info!(target: LOG_TARGET, "[Reconnect] {cid}: nobody wants the new link; closing it");
        logged(cid, "closing an unowned link", remote.disconnect().await);
        return false;
    };
    #[cfg(feature = "vpn")]
    crate::kernel::vpn::signed_in::on_sign_in(this, cid);
    c2s_reader::spawn(
        SessionRoute::new(subscribers, this.tx_to_localhost_clients.clone()),
        cid,
        stream,
        connect_request_id,
        this.c2s_readers(),
    );
    this.supervisors.signal(cid, Signal::Link(LinkStatus::Up));
    #[cfg(feature = "vpn")]
    crate::kernel::vpn::advertised_watch::watch(this, cid);
    #[cfg(all(feature = "vpn", unix))]
    crate::kernel::vpn::server_addresses::signed_in(this, cid).await;
    super::carried::watch(this, cid);
    let windows = crate::kernel::membership::windows_of(this, cid);
    crate::kernel::peer_sync::sync_after_connect(this.remote(), cid, windows);
    // Consent may have changed while the link was down, from another device.
    this.telemetry_session_started(cid).await;
    let sent = notify(
        this,
        cid,
        InternalServiceResponse::ServerReconnected(ServerReconnected {
            cid,
            request_id: None,
        }),
    );
    logged(cid, "sending ServerReconnected", sent);
    true
}
