//! The unattended VPN agent: the account the start-up file names, signed in by the agent itself
//! through the same handlers a window's requests take, and the role it runs.

mod account;
mod again;
mod answer;
mod audience;
pub(super) mod choices;
mod egress;
mod exit;
mod follow;
mod held;
mod key;
mod peers;
mod route;
mod served;

use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::prelude::{default_session_security_settings, Ratchet, SecBuffer};
use citadel_vpn_helper_client::wire::Ended as HelperEnded;
use std::convert::Infallible;
use std::sync::Arc;

use super::protection::Protection;
use super::startup::{Peers, Role, Startup};
use crate::kernel::negotiation::ExitSays;
use crate::kernel::requests::device_identity_publish;
use crate::kernel::CitadelWorkspaceService;
use again::Halt;
use answer::Acceptance;
use audience::{now_ms, Who};
use held::Held;
use parking_lot::Mutex;
use route::Route;
use served::Served;

pub use egress::{ExitClient, ExitEgress, MachineExit, ReadyExit};

/// A start-up file, the password its `password_file` held, and where an exit's traffic leaves,
/// each given by the binary.
pub struct UnattendedVpn {
    pub startup: Startup,
    pub password: SecBuffer,
    pub egress: Arc<dyn ExitEgress>,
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

/// What the binary gave, and whether the machine goes without its VPN now.
pub(crate) struct Unattended {
    given: UnattendedVpn,
    pub(crate) protection: Protection,
}

impl Unattended {
    /// Said by whoever hears first that the person turned the VPN off: the helper answers one at a time.
    pub(super) fn say_it_stays_off(&self, ended: HelperEnded) {
        let asks_for_vpn = matches!(self.startup.role, Role::Client(_));
        if let Some(line) = choices::stays_off(asks_for_vpn, Some(ended)) {
            log::warn!(target: "citadel", "{line}");
        }
    }
}

impl std::ops::Deref for Unattended {
    type Target = UnattendedVpn;
    fn deref(&self) -> &UnattendedVpn {
        &self.given
    }
}

impl<T: IOInterface + Sync, R: Ratchet> CitadelWorkspaceService<T, R> {
    /// Run the start-up file's account and role once the agent starts.
    pub fn with_vpn_startup(mut self, unattended: UnattendedVpn) -> Self {
        self.vpn_startup = Some(Arc::new(Unattended {
            given: unattended,
            protection: Protection::default(),
        }));
        self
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
        if let Some(line) = choices::may_stay_blocked(&unattended.startup.role) {
            log::warn!(target: "citadel", "{line}");
        }
        let status = crate::kernel::requests::vpn_helper_now(&this).await;
        // `block::watch_what_is_left` asks now too: the helper may tell either that it is busy.
        let _unsaved = super::ended::hear(&this, super::ended::told_by(&status)).await;
        let ended = match unattended.then {
            Then::Run => Err(keep_running(&this, &unattended).await),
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

/// The account run again each time the agent gave its session up, until something ends it: why.
async fn keep_running<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    unattended: &Unattended,
) -> String {
    let runs_client = matches!(unattended.startup.role, Role::Client(_));
    let lost = |why: String, after: std::time::Duration| async move {
        let has_a_tunnel = !this.vpn_tunnels.lock().is_empty();
        if runs_client && choices::goes_unprotected(has_a_tunnel, super::block::now(this).await) {
            let _said = unattended.protection.lost();
        }
        log::warn!(target: "citadel", "[VPN] unattended: {why}; signing in again in {after:?}");
    };
    again::keep_running(|resuming| run(this, unattended, resuming), lost).await
}

/// One sign-in and all that runs on it, until it halts. `resuming` is after a session the agent
/// gave up: the account was signed in here before, so it is never registered.
async fn run<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    unattended: &UnattendedVpn,
    resuming: bool,
) -> Result<Infallible, Halt> {
    let startup = &unattended.startup;
    let settings = default_session_security_settings();
    let mut route = Route::open(this);
    let me = account::sign_in(&mut route, startup, unattended.password.clone(), resuming).await?;
    if resuming {
        log::info!(target: "citadel", "[VPN] unattended: {} is signed in again", startup.account.username);
    }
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
    let named = Arc::new(tokio::sync::Notify::new());
    let serving = match &startup.role {
        Role::Client(client) => {
            let exit = peers::cid_of(&everyone, &client.exit).ok_or_else(|| {
                Halt::Final(format!(
                    "the exit {:?} has no account on this server",
                    client.exit
                ))
            })?;
            peers::reach(&mut route, me, exit, settings).await?;
            let reading = crate::kernel::requests::vpn_reading_now(this, me).await;
            if super::ended::turned_off(reading.ended) {
                log::info!(target: "citadel", "[VPN] unattended: no tunnel is made: VPN was turned off");
                super::own_choice::chose(this, me, None);
            } else if key::may_start(this, me, !resuming).await {
                let wanted = choices::client_settings(client, exit);
                super::drive::set(this, me, &wanted, Some(exit), reading.held).await;
                log::info!(target: "citadel", "[VPN] unattended: the tunnel through {exit} is asked for ({:?})", reading.support);
            }
            None
        }
        Role::Exit(exit) => {
            publish_identity(this, me).await;
            let egress = (exit.clone(), unattended.egress.as_ref());
            let audience = (who.clone(), named.clone());
            let serving = exit::serve_exit(this, me, egress, audience, (served.clone(), rejoined));
            Some(serving?)
        }
        Role::RelayOnly => None,
    };
    let halt = follow::follow(this, (me, settings), &mut route, (&who, &named), &served).await;
    // The egress holds the machine's device and rules: gone before another run makes them again.
    if let Some(serving) = serving {
        serving.abort();
        let _ended = serving.await;
    }
    Err(halt)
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
