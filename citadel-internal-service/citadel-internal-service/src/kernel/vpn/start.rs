//! Starting a session's tunnel with the agent's own ports.

use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::vpn::{VpnServerChoice, VpnSettings};
use citadel_sdk::prelude::Ratchet;

#[cfg(unix)]
use super::other_end::OtherEnd;
use super::tunnel::ask::Ask;
use super::tunnel::handle::TunnelHandle;
use crate::kernel::CitadelWorkspaceService;

/// How long a call to the helper may wait for its answer: applying a plan changes routes, DNS
/// and the firewall in turn.
#[cfg(unix)]
const HELPER_CALL_DEADLINE: std::time::Duration = std::time::Duration::from_secs(10);

/// What starting an account's tunnel goes by.
#[derive(Debug, Clone)]
pub(crate) struct Starting {
    pub(crate) settings: VpnSettings,
    /// What it is asked first, in this order.
    pub(crate) first: Vec<Ask>,
    /// The tunnel comes back by itself after the agent restarted, `Some(true)` when the helper
    /// still blocks for the last one.
    pub(crate) again: Option<bool>,
}

/// Starts the tunnel of account `cid`, the only one it has while this agent runs.
#[cfg(unix)]
pub(crate) fn start<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    starting: Starting,
    carriers: super::tunnel::machine::Carriers,
) -> Option<TunnelHandle> {
    use super::ended_notice::About;
    use super::tunnel::agent_ports::{toward, SessionTaps};
    use super::tunnel::core::{Tunnel, TurnedOnBy};
    use super::tunnel::handle::{asked_of, performance};
    use super::tunnel::helper_socket::HelperSocket;
    use super::tunnel::machine::Machine;
    use super::tunnel::paths::AccountPaths;

    let socket = helper_socket(this)?;
    let Starting {
        settings,
        first,
        again,
    } = starting;
    let about = About::of(cid, this.server_connection_map.read().get(&cid)?);
    let (notices, untold) = (this.notices.clone(), this.vpn_block.untold.clone());
    let tell = Box::new(move |why| {
        let _told = untold.tell(&notices, None, (about.clone(), why));
    });
    let saving = this.clone();
    let save_end = Box::new(move |end| {
        let this = saving.clone();
        let save: futures::future::BoxFuture<'static, bool> =
            Box::pin(async move { super::ended::save(&this, cid, end).await });
        save
    });
    let asked = match asked_of(&settings) {
        Ok(asked) => asked,
        Err(why) => {
            log::error!(target: "citadel", "[VPN] the tunnel for {cid} is not started: its settings are refused ({why:?})");
            return None;
        }
    };
    let unattended = this.vpn_startup.as_deref();
    let by = turned_on_by(unattended.and_then(|u| u.startup.client.as_ref()));
    let helper = HelperSocket::new(
        socket,
        HELPER_CALL_DEADLINE,
        performance(settings.profile),
        own_connections(this),
        by,
    );
    let protection = unattended.map_or_else(Default::default, |u| u.protection.clone());
    let core = Tunnel::new(asked, by);
    let core = match again {
        Some(blocked) => core.resumed(blocked),
        None => core,
    };
    // Said by the account's loop while no tunnel ran: this one says that it is over.
    let core = match by {
        TurnedOnBy::StartUpFile if protection.is_lost() => core.after_an_outage(),
        _ => core,
    };
    let listed_only = listed_only(&settings);
    let ends = toward(
        SessionTaps::new(this.server_connection_map.clone(), cid),
        vet(this.clone(), cid, listed_only),
        super::meet::reach(this.clone(), cid, listed_only),
        no_path(this.peer_paths.clone(), cid),
    );
    let paths = Box::new(AccountPaths {
        paths: this.peer_paths.clone(),
        sessions: this.server_connection_map.clone(),
        cid,
    });
    let around = Machine {
        carriers: carriers.clone(),
        protection,
        paths,
        tell,
        save_end,
        records: this.vpn_block.people.records(cid),
    };
    let (asks, status) = super::tunnel::shell::start(core, helper, ends, around);
    crate::rt::spawn(super::windows::tell_changes(
        this.clone(),
        cid,
        status.clone(),
    ));
    crate::rt::spawn(super::own_choice::follow(this.clone(), cid, status.clone()));
    crate::rt::spawn(super::confirm_me::follow(this.clone(), cid, status.clone()));
    crate::rt::spawn(super::block::follow(this.vpn_block.clone(), status.clone()));
    let handle = TunnelHandle::new(settings, asks, status, carriers);
    first.into_iter().for_each(|ask| handle.ask(ask));
    Some(handle)
}

/// The agent's own connections, as its tunnels keep them outside.
#[cfg(unix)]
pub(crate) fn own_connections<T, R: Ratchet>(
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
pub(crate) fn turned_on_by(
    client: Option<&super::startup::ClientRole>,
) -> super::tunnel::core::TurnedOnBy {
    use super::tunnel::core::TurnedOnBy;
    match client {
        Some(_) => TurnedOnBy::StartUpFile,
        None => TurnedOnBy::Person,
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

/// By what account `cid` uses person `server`'s computer.
#[cfg(unix)]
pub(super) fn agreed_to<T: IOInterface, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    server: u64,
) -> super::people::Agreed {
    let file = this.vpn_startup.as_deref();
    match file.and_then(|file| file.startup.client.as_ref()) {
        Some(_) => super::people::Agreed::InFile,
        None => this.vpn_block.people.agreed(cid, server),
    }
}

/// The check session `cid` makes before it uses a server: the list and what the node said and
/// proved, as the session holds them when the tunnel opens toward it. One the account's own exit
/// serves is not used.
#[cfg(unix)]
fn vet<T: IOInterface + Sync, R: Ratchet>(
    this: CitadelWorkspaceService<T, R>,
    cid: u64,
    listed_only: bool,
) -> Box<dyn Fn(u64) -> Result<(), super::tunnel::ports::NotTaken> + Send> {
    use super::tunnel::ports::NotTaken;
    Box::new(move |server| {
        {
            let sessions = this.server_connection_map.read();
            let conn = sessions.get(&cid).ok_or(NotTaken::NotYet)?;
            let heard = conn.hellos.heard_from(server);
            let confirms = conn.hellos.says().server_confirms;
            let person = (!listed_only).then(|| agreed_to(&this, cid, server));
            let mine = this.vpn_block.people.records(cid).borrow().clone();
            let agreed = (person.as_ref(), &mine);
            super::usable::vet(&conn.vpn_servers, agreed, server, heard, confirms)?;
            conn.vpn_offering.yield_to_tunnel(OtherEnd::of(server))?;
        }
        match super::own_choice::toward(&this, cid, server) {
            true => Ok(()),
            false => Err(NotTaken::NotYet),
        }
    })
}

/// Whether session `cid`'s connection to a peer goes through the workspace's server, with no try
/// for another way under way.
#[cfg(unix)]
fn no_path(
    paths: std::sync::Arc<crate::kernel::peer_paths::PeerPaths>,
    cid: u64,
) -> Box<dyn Fn(u64) -> bool + Send> {
    let parked = move |peer| paths.path_parked(cid, peer);
    Box::new(move |server| OtherEnd::of(server).peer().is_some_and(&parked))
}

/// The helper's socket: the start-up file's, for an unattended client, else the system's.
pub(crate) fn helper_socket<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
) -> Option<std::path::PathBuf> {
    #[cfg(feature = "test-seams")]
    if let Some(socket) = this.seams.vpn_helper() {
        return Some(socket);
    }
    let file = this.vpn_startup.as_deref();
    match file.and_then(|u| u.startup.client.as_ref()) {
        Some(client) => Some(client.helper_socket.clone()),
        None => citadel_vpn_helper_client::socket_path().map(std::path::Path::to_path_buf),
    }
}

/// No helper serves this platform yet (Windows is phase 2), so no agent here reports `Ready`.
#[cfg(not(unix))]
pub(crate) fn start<T: IOInterface + Sync, R: Ratchet>(
    _this: &CitadelWorkspaceService<T, R>,
    _cid: u64,
    _starting: Starting,
    _carriers: super::tunnel::machine::Carriers,
) -> Option<TunnelHandle> {
    None
}

#[cfg(all(test, unix))]
#[path = "start_tests.rs"]
mod tests;
