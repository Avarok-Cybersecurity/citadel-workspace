//! Starting a session's tunnel with the agent's own ports, and telling the session's windows of
//! each change it goes through.

use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::vpn::{VpnServerChoice, VpnSettings, VpnStopReason};
use citadel_sdk::prelude::Ratchet;

use crate::kernel::CitadelWorkspaceService;

/// How long a call to the helper may wait for its answer: applying a plan changes routes, DNS
/// and the firewall in turn.
#[cfg(unix)]
const HELPER_CALL_DEADLINE: std::time::Duration = std::time::Duration::from_secs(10);

#[cfg(unix)]
pub(crate) async fn start<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    server: u64,
    settings: VpnSettings,
    address: &str,
) {
    use super::ended_notice::About;
    use super::tunnel::agent_ports::{toward, Machine, TunnelTaps};
    use super::tunnel::ask::Ask;
    use super::tunnel::core::{Tunnel, TurnedOnBy};
    use super::tunnel::handle::{performance, tunnel_choices, TunnelHandle};
    use super::tunnel::helper_socket::HelperSocket;
    use crate::kernel::session_route::SessionRoute;

    let Some(socket) = helper_socket(this) else {
        return;
    };
    let carriers = super::carriers::of(address).await;
    let (taps, route, key, turn, tell) = {
        let sessions = this.server_connection_map.read();
        let Some(conn) = sessions.get(&cid) else {
            return;
        };
        let route = SessionRoute::new(
            conn.subscribers.clone(),
            this.tx_to_localhost_clients.clone(),
        );
        let (notices, about) = (this.notices.clone(), About::of(cid, conn));
        let tell =
            Box::new(move |why: VpnStopReason| notices.send_notice(&about.notice(why.into())));
        (
            conn.vpn_taps.clone(),
            route,
            super::drive::server_key(conn),
            conn.vpn_turn.clone(),
            tell,
        )
    };
    let (want, choices, block) = match tunnel_choices(&settings) {
        Ok(asked) => asked,
        Err(why) => {
            log::error!(target: "citadel", "[VPN] the tunnel for {cid} is not started: its settings are refused ({why:?})");
            return;
        }
    };
    let helper = HelperSocket::new(
        socket,
        HELPER_CALL_DEADLINE,
        performance(settings.profile),
        own_connections(this),
    );
    let unattended = this.vpn_startup.as_deref();
    let by = turned_on_by(unattended.map(|unattended| &unattended.startup.role));
    let protection = unattended.map_or_else(Default::default, |u| u.protection.clone());
    let core = Tunnel::new(want, choices, block, by);
    // The last tunnel went with the session the agent gave up: this one goes on recovering.
    let core = match by {
        TurnedOnBy::StartUpFile if protection.is_lost() => core.after_an_outage(),
        _ => core,
    };
    let listed_only = listed_only(&settings);
    // The account's supervisor dials the peers it wants; the tunnel's server is one of them.
    this.supervise(cid);
    let ends = toward(
        TunnelTaps(taps),
        vet(this.server_connection_map.clone(), cid, listed_only),
        super::meet::reach(this.clone(), cid, listed_only),
    );
    let (asks, status) = super::tunnel::shell::start(
        core,
        want,
        helper,
        ends,
        Machine {
            carriers,
            protection,
            turn,
            tell,
        },
    );
    let _ = asks.send(Ask::TurnOn { server });
    crate::rt::spawn(tell_windows(
        this.host_io(),
        this.server_connection_map.clone(),
        cid,
        key,
        status.clone(),
        route,
    ));
    super::drive::install(this, cid, TunnelHandle::new(settings, asks, status));
}

/// The agent's own connections, as its tunnels keep them outside.
#[cfg(unix)]
fn own_connections<T, R: Ratchet>(
    _this: &CitadelWorkspaceService<T, R>,
) -> Box<dyn super::own_connections::OwnConnections> {
    #[cfg(feature = "test-seams")]
    if let Some(own) = _this.seams.own_connections() {
        return own;
    }
    Box::new(super::own_connections::ThisProcess)
}

/// What turns this agent's tunnels on: its start-up file, when that makes it a client.
#[cfg(unix)]
pub(crate) fn turned_on_by(role: Option<&super::startup::Role>) -> super::tunnel::core::TurnedOnBy {
    use super::{startup::Role, tunnel::core::TurnedOnBy};
    match role {
        Some(Role::Client(_)) => TurnedOnBy::StartUpFile,
        Some(Role::Exit(_) | Role::RelayOnly) | None => TurnedOnBy::Person,
    }
}

/// Whether the account chose among its workspace's servers, which only the signed list names.
#[cfg(unix)]
fn listed_only(settings: &VpnSettings) -> bool {
    match settings.server {
        VpnServerChoice::Automatic | VpnServerChoice::WorkspaceServer { .. } => true,
        VpnServerChoice::Person { .. } => false,
    }
}

/// The check session `cid` makes before it uses a server: the list and what the node said and
/// proved, as the session holds them when the tunnel opens toward it.
#[cfg(unix)]
fn vet<R: Ratchet>(
    sessions: std::sync::Arc<
        parking_lot::RwLock<std::collections::HashMap<u64, crate::kernel::Connection<R>>>,
    >,
    cid: u64,
    listed_only: bool,
) -> Box<dyn Fn(u64) -> Result<(), super::tunnel::ports::NotTaken> + Send> {
    use super::tunnel::ports::NotTaken;
    Box::new(move |server| {
        let sessions = sessions.read();
        let conn = sessions.get(&cid).ok_or(NotTaken::NotYet)?;
        super::usable::vet(
            conn.vpn_list.as_ref(),
            listed_only,
            server,
            conn.hellos.heard_from(server),
        )
    })
}

/// The helper's socket: the start-up file's, for an unattended client, else the system's.
pub(crate) fn helper_socket<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
) -> Option<std::path::PathBuf> {
    use super::startup::Role;
    #[cfg(feature = "test-seams")]
    if let Some(socket) = this.seams.vpn_helper() {
        return Some(socket);
    }
    match this
        .vpn_startup
        .as_deref()
        .map(|unattended| &unattended.startup.role)
    {
        Some(Role::Client(client)) => Some(client.helper_socket.clone()),
        _ => citadel_vpn_helper_client::socket_path().map(std::path::Path::to_path_buf),
    }
}

/// No helper serves this platform yet (Windows is phase 2), so no agent here reports `Ready`.
#[cfg(not(unix))]
pub(crate) async fn start<T: IOInterface + Sync, R: Ratchet>(
    _this: &CitadelWorkspaceService<T, R>,
    _cid: u64,
    _server: u64,
    _settings: VpnSettings,
    _address: &str,
) {
}

/// Sends each change of the tunnel to every window of session `cid`, until the tunnel ends.
#[cfg(unix)]
async fn tell_windows<R: Ratchet>(
    io: std::sync::Arc<dyn crate::kernel::ilm::HostIo>,
    sessions: std::sync::Arc<
        parking_lot::RwLock<std::collections::HashMap<u64, crate::kernel::Connection<R>>>,
    >,
    cid: u64,
    key: Option<String>,
    mut status: tokio::sync::watch::Receiver<super::tunnel::ask::TunnelStatus>,
    route: crate::kernel::session_route::SessionRoute,
) {
    use super::respond::{current, Context};
    use crate::kernel::conversations::kv::HostKv;
    use citadel_internal_service_types::{InternalServiceResponse, VpnSupport};
    while status.changed().await.is_ok() {
        let tunnel = status.borrow_and_update().clone();
        let store = HostKv::account(io.clone(), cid);
        // The list as the session holds it now: a new one may have arrived since the start.
        let advertised = sessions.read().get(&cid).and_then(|c| c.vpn_list.clone());
        let workspace_servers = super::advertised::listed(advertised.as_ref());
        let cx = Context {
            store: &store,
            // A tunnel runs only on an agent whose helper was ready.
            support: VpnSupport::Ready,
            unfit: None,
            held: false,
            server: key.as_deref(),
            workspace_servers: &workspace_servers,
            tunnel: Some(tunnel),
            advertised: advertised.as_ref(),
        };
        match current(cx, cid).await {
            Ok(view) => {
                route.send(InternalServiceResponse::VpnNotification(view));
            }
            Err(why) => log::warn!(target: "citadel", "[VPN] no view for {cid}: {why:?}"),
        }
    }
}

#[cfg(all(test, unix))]
#[path = "start_tests.rs"]
mod tests;
