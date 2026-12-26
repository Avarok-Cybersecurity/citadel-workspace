//! The unattended VPN agent: the account the start-up file names, signed in by the agent itself
//! through the same handlers a window's requests take, and the role it runs.

mod account;
mod answer;
mod audience;
mod choices;
#[cfg(unix)]
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
mod exit;
mod follow;
mod held;
mod peers;
mod route;
mod served;

use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::prelude::{default_session_security_settings, Ratchet, SecBuffer};
use std::sync::Arc;

use super::startup::{Peers, Role, Startup};
use crate::kernel::negotiation::ExitSays;
use crate::kernel::requests::device_identity_publish;
use crate::kernel::CitadelWorkspaceService;
use answer::Acceptance;
use audience::{now_ms, Who};
use held::Held;
use parking_lot::Mutex;
use route::Route;
use served::Served;

/// A start-up file and the password its `password_file` held, read by the binary.
pub struct UnattendedVpn {
    pub startup: Startup,
    pub password: SecBuffer,
    pub then: Then,
    /// Told how the account's run, or its deregistration, ended: the binary ends the process.
    pub ended: Ended,
}

/// What the agent does with the start-up file's account.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Then {
    /// Sign in (registering the account first when this agent holds none) and run its role.
    Run,
    /// Sign in, never registering, and deregister the account: a teardown's one-shot.
    Deregister,
}

/// Called once, with why the run or the deregistration ended, or `Ok` when a deregistration did.
pub type Ended = Arc<dyn Fn(Result<(), String>) + Send + Sync>;

impl<T: IOInterface + Sync, R: Ratchet> CitadelWorkspaceService<T, R> {
    /// Run the start-up file's account and role once the agent starts.
    pub fn with_vpn_startup(mut self, unattended: UnattendedVpn) -> Self {
        self.vpn_startup = Some(Arc::new(unattended));
        self
    }
}

/// Says `exit`, or that none runs, on session `me`'s lanes.
#[cfg(target_os = "linux")]
fn say_exit<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    me: u64,
    exit: Option<ExitSays>,
) {
    if let Some(conn) = this.server_connection_map.write().get_mut(&me) {
        conn.hellos.set_exit(exit);
    }
}

/// What the running exit says now: whom it serves, and whom it asks the server about.
fn say_audience<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    me: u64,
    who: &Who,
) {
    if let Some(conn) = this.server_connection_map.write().get_mut(&me) {
        if let Some(exit) = conn.hellos.says().exit.clone() {
            let (users, asks) = (who.users(now_ms()), who.asks());
            conn.hellos.set_exit(Some(ExitSays {
                users,
                asks,
                ..exit
            }));
        }
    }
}

/// Called as the agent starts.
pub(crate) fn start<T: IOInterface + Sync, R: Ratchet>(this: &CitadelWorkspaceService<T, R>) {
    let Some(unattended) = this.vpn_startup.clone() else {
        return;
    };
    let this = this.clone();
    drop(crate::rt::spawn(async move {
        let account = &unattended.startup.account;
        log::info!(target: "citadel", "[VPN] unattended: {} on {} ({:?})", account.username, account.server, unattended.then);
        let ended = match unattended.then {
            Then::Run => run(&this, &unattended).await,
            Then::Deregister => deregister(&this, &unattended).await,
        };
        match &ended {
            Ok(()) => {
                log::info!(target: "citadel", "[VPN] unattended: {} {:?} ended", account.username, unattended.then)
            }
            Err(why) => {
                log::error!(target: "citadel", "[VPN] unattended: {} {:?} ended: {why}", account.username, unattended.then)
            }
        }
        (unattended.ended)(ended);
    }));
}

async fn run<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    unattended: &UnattendedVpn,
) -> Result<(), String> {
    let startup = &unattended.startup;
    let settings = default_session_security_settings();
    let mut route = Route::open(this);
    let me = account::sign_in(&mut route, startup, unattended.password.clone()).await?;
    let everyone = peers::everyone(&mut route, me).await?;
    let who = Arc::new(Mutex::new(match &startup.peers {
        Peers::Named(names) => {
            let mut acceptance = Acceptance::new(names);
            for (cid, username) in &everyone {
                acceptance.learn(*cid, username);
            }
            Who::Named(acceptance)
        }
        Peers::Workspace(checks) => Who::Workspace(Held::new(*checks)),
    }));
    if let Some(on) = startup.vpn_relay {
        peers::forward_vpn(&mut route, me, on).await?;
    }
    let (served, rejoined) = Served::new();
    match &startup.role {
        Role::Client(client) => {
            let exit = peers::cid_of(&everyone, &client.exit).ok_or_else(|| {
                format!("the exit {:?} has no account on this server", client.exit)
            })?;
            peers::reach(&mut route, me, exit, settings).await?;
            let support = crate::kernel::requests::vpn_support_now(this).await;
            let wanted = choices::client_settings(client, exit);
            super::drive::set(this, me, &wanted, Some(exit), support).await;
            log::info!(target: "citadel", "[VPN] unattended: the tunnel through {exit} is asked for ({support:?})");
        }
        Role::Exit(exit) => {
            publish_identity(this, me).await;
            serve_exit(
                this,
                me,
                exit.clone(),
                who.clone(),
                (served.clone(), rejoined),
            )?
        }
        Role::RelayOnly => {}
    }
    follow::follow(this, (me, settings), &mut route, &who, &served).await
}

/// Gives the server the account's identity key, whose fingerprint it advertises the exit with:
/// before the exit says its offer, which has the server make the list. Without it the exit still
/// serves the peers that name it.
async fn publish_identity<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    me: u64,
) {
    let published = match this.account_key(me) {
        Ok(key) => device_identity_publish::publish_identity(this, me, &key).await,
        Err(why) => Err(why),
    };
    if let Err(why) = published {
        log::error!(target: "citadel", "[VPN] unattended: the server cannot advertise this exit: {why}");
    }
}

async fn deregister<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    unattended: &UnattendedVpn,
) -> Result<(), String> {
    let mut route = Route::open(this);
    account::deregister(&mut route, &unattended.startup, unattended.password.clone()).await
}

/// The exit, served until its egress ends; the reason is logged.
#[cfg(target_os = "linux")]
fn serve_exit<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    me: u64,
    exit: super::startup::ExitRole,
    who: Arc<Mutex<Who>>,
    clients: (Served, tokio::sync::mpsc::UnboundedReceiver<served::Client>),
) -> Result<(), String> {
    let port = citadel_sdk::vpn::os::NftEgress::new(exit.nft.clone())
        .map_err(|why| format!("{}: {why}", exit.nft.display()))?;
    let taps = {
        let sessions = this.server_connection_map.read();
        let conn = sessions.get(&me).ok_or("the session ended as it began")?;
        conn.vpn_taps.clone()
    };
    let (audience, users, asks) = {
        let who = who.lock();
        (who.audience(), who.users(now_ms()), who.asks())
    };
    let offer = exit.offer(audience.clone());
    say_exit(this, me, Some(ExitSays { offer, users, asks }));
    let serves = move |peer| who.lock().serves(peer, now_ms());
    let this = this.clone();
    drop(crate::rt::spawn(async move {
        match exit::serve(&exit, audience, taps, clients, serves, port).await {
            Ok(ended) => {
                log::error!(target: "citadel", "[VPN] unattended: the exit ended: {ended:?}")
            }
            Err(why) => {
                log::error!(target: "citadel", "[VPN] unattended: the exit did not start: {why}")
            }
        }
        say_exit(&this, me, None);
    }));
    Ok(())
}

/// An exit runs on Linux only; the binary refuses the file elsewhere.
#[cfg(not(target_os = "linux"))]
fn serve_exit<T: IOInterface + Sync, R: Ratchet>(
    _this: &CitadelWorkspaceService<T, R>,
    _me: u64,
    _exit: super::startup::ExitRole,
    _who: Arc<Mutex<Who>>,
    _clients: (Served, tokio::sync::mpsc::UnboundedReceiver<served::Client>),
) -> Result<(), String> {
    Err("an exit runs on Linux only".into())
}
