//! What an answered VPN request does to the account's tunnel: saved settings start, change or
//! end it; a pause, a resume or a continue is asked of it. Each change of the tunnel goes to
//! every window of the session as a `VpnNotification`.

use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::vpn::{VpnAction, VpnServerChoice, VpnSettings};
use citadel_internal_service_types::{InternalServiceRequest, InternalServiceResponse};
use citadel_sdk::prelude::Ratchet;
use parking_lot::Mutex;
use std::collections::HashMap;
use std::sync::Arc;

use super::signed_in;
use super::start::{start, Starting};
use super::tunnel::ask::{Ask, TunnelStatus};
use super::tunnel::handle::{automatic_server, chosen_server, TunnelHandle};
use super::KeyDoubt;
use crate::kernel::conversations::kv::HostKv;
use crate::kernel::reconnect::pinned_server::standing;
use crate::kernel::reconnect::LinkState;
use crate::kernel::CitadelWorkspaceService;

/// Every account's tunnel on this agent, kept apart from its session, which it outlives. Whoever
/// needs the sessions too locks these first.
pub(crate) type Tunnels = Arc<Mutex<HashMap<u64, TunnelHandle>>>;

/// The account whose tunnel has the helper now: it is the machine's one, and this agent's
/// tunnels are its only callers here.
pub(crate) fn holder(tunnels: &Tunnels) -> Option<u64> {
    let tunnels = tunnels.lock();
    let holds = |handle: &TunnelHandle| handle.holds_the_helper();
    tunnels
        .iter()
        .find_map(|(cid, handle)| holds(handle).then_some(*cid))
}

/// The tunnel's status, for a view.
pub(crate) fn tunnel_status<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
) -> Option<TunnelStatus> {
    let tunnels = this.vpn_tunnels.lock();
    let status = tunnels.get(&cid)?.status.borrow().clone();
    Some(status)
}

/// Acts on `request` once it was answered with a view.
pub(crate) async fn after<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    request: &InternalServiceRequest,
    answer: &InternalServiceResponse,
    held: bool,
) {
    let InternalServiceResponse::VpnSettings(view) = answer else {
        return;
    };
    match request {
        InternalServiceRequest::SetVpnSettings { settings, .. } => {
            if settings.enabled {
                let agent = HostKv::global(this.host_io());
                let account = HostKv::account(this.host_io(), cid);
                if let Err(why) = super::store::turned_on(&agent, &account).await {
                    log::error!(target: "citadel", "[VPN] a turn-off from before this choice may undo it at the next start: {why:?}");
                }
            }
            let server = match settings.server {
                VpnServerChoice::Automatic => {
                    automatic_server(view.workspace_agreed, &view.offered)
                }
                named => chosen_server(named),
            };
            set(this, cid, settings, server, held).await
        }
        InternalServiceRequest::VpnAct { action, .. } => {
            let ask = match action {
                VpnAction::Pause { seconds } => Ask::Pause { seconds: *seconds },
                VpnAction::Resume => Ask::Resume,
                VpnAction::ContinueDespiteOverlap => Ask::Continue,
                _ => return,
            };
            ask_of(this, cid, ask);
        }
        _ => {}
    }
}

/// Account `cid`'s tunnel made to do what `settings` ask, through `server`. `held`: the helper
/// blocks for a tunnel an earlier agent had.
pub(crate) async fn set<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    settings: &VpnSettings,
    server: Option<u64>,
    held: bool,
) {
    match server.filter(|_| settings.enabled) {
        Some(server) => turn_on(this, cid, settings, server, held.then_some(true)).await,
        None if settings.enabled => {
            log::warn!(target: "citadel", "[VPN] {cid}: no server to use yet");
        }
        None => {
            let mut tunnels = this.vpn_tunnels.lock();
            if let Some(running) = tunnels.get_mut(&cid) {
                return running.turn_off();
            }
            if held {
                let starting = Starting {
                    settings: settings.clone(),
                    first: vec![Ask::TurnOff],
                    again: Some(true),
                };
                let handle = start(this, cid, starting, Default::default());
                tunnels.extend(handle.map(|handle| (cid, handle)));
            }
        }
    }
}

pub(super) async fn turn_on<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    settings: &VpnSettings,
    server: u64,
    again: Option<bool>,
) {
    let (address, key) = {
        let sessions = this.server_connection_map.read();
        let Some(conn) = sessions.get(&cid) else {
            return;
        };
        (conn.server_address.clone(), conn.resumes_under)
    };
    let mut doubt = signed_in::doubt_noted(this, cid, standing(this, cid, key).await).await;
    if again.is_some() {
        let account = HostKv::account(this.host_io(), cid);
        doubt = signed_in::doubt_by_itself(doubt, super::store::is_key_changed(&account).await);
    }
    // The account's supervisor dials the peers it wants; the tunnel's server is one of them.
    this.supervise(cid);
    let found = super::carriers::of(&address).await;
    let mut tunnels = this.vpn_tunnels.lock();
    match tunnels.get_mut(&cid) {
        Some(running) if running.runs_on(settings) => {}
        Some(running) => running.change(server, settings.clone(), found),
        None => {
            // A session that ends or returns from here on tells the tunnel itself.
            let link = this.server_connection_map.read().get(&cid).map(|c| c.link);
            let starting = Starting {
                settings: settings.clone(),
                first: first_asks(server, doubt, link),
                again,
            };
            let handle = start(this, cid, starting, Arc::new(Mutex::new(found)));
            tunnels.extend(handle.map(|handle| (cid, handle)));
        }
    }
    drop(tunnels);
    // Asked for right behind the turn-on, so nothing opens toward a server not confirmed.
    if let Some(doubt) = doubt {
        doubt_server(this, cid, doubt);
    }
}

/// What a tunnel made while its session's link is `link` is asked. That the workspace is not there
/// goes before the turn-on: its first word to the helper ends the block's clock otherwise.
pub(super) fn first_asks(
    server: u64,
    doubt: Option<KeyDoubt>,
    link: Option<LinkState>,
) -> Vec<Ask> {
    let away = match (doubt, link) {
        (Some(doubt), _) => Some(Ask::ServerKey { doubt }),
        (None, Some(LinkState::Up)) => None,
        (None, _) => Some(Ask::SessionAway),
    };
    away.into_iter().chain([Ask::TurnOn { server }]).collect()
}

/// Tells account `cid`'s tunnel, if it has one, that its session left (`SessionAway`) or came
/// back (`SessionBack`).
pub(crate) fn ask_of<T: IOInterface, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    ask: Ask,
) {
    if let Some(tunnel) = this.vpn_tunnels.lock().get(&cid) {
        tunnel.ask(ask);
    }
}

/// Account `cid`'s session to its workspace ended, whatever ended it but the person.
pub(crate) fn session_away<T: IOInterface, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
) {
    ask_of(this, cid, Ask::SessionAway);
}

/// The server that answered account `cid`'s sign-in is not known to be its workspace's.
pub(crate) fn doubt_server<T: IOInterface, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    doubt: KeyDoubt,
) {
    ask_of(this, cid, Ask::ServerKey { doubt });
}

/// The agent ends account `cid`'s session while this is `true`: that is no sign-out.
pub(crate) fn agent_ends_session<T: IOInterface, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    ends: bool,
) {
    if let Some(tunnel) = this.vpn_tunnels.lock().get_mut(&cid) {
        tunnel.agent_ends_session = ends;
    }
}

/// What the person signing out, or removing the account, does to its tunnel. Decided here and
/// nowhere else (docs/plans/vpn/24 §24.3: the owner's to settle).
const SIGNED_OUT: SignedOut = SignedOut::TurnsOff;

#[allow(dead_code)] // The other answer the owner may give: one word above changes it.
enum SignedOut {
    TurnsOff,
    /// The block stays until the ten minutes of an absent workspace have passed.
    KeepsBlocking,
}

/// The person signed account `cid` out, or removed it. The agent giving a session up is no
/// sign-out: the tunnel goes on waiting for it.
pub(crate) fn signed_out<T: IOInterface, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
) {
    let mut tunnels = this.vpn_tunnels.lock();
    if let Some(tunnel) = tunnels.get_mut(&cid).filter(|t| !t.agent_ends_session) {
        match SIGNED_OUT {
            SignedOut::TurnsOff => tunnel.turn_off(),
            SignedOut::KeepsBlocking => tunnel.ask(Ask::SessionAway),
        }
    }
}

/// The workspace server's identity as session `conn`'s link holds it: the digest of the key it
/// resumes under, which an identity account holds to the key it pinned.
pub(crate) fn server_key<R: Ratchet>(conn: &crate::kernel::Connection<R>) -> Option<String> {
    conn.resumes_under.map(|id| hex::encode(id.as_bytes()))
}
