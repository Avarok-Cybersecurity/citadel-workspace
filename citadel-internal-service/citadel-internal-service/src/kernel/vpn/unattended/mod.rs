//! The unattended VPN agent: the account the start-up file names, signed in by the agent itself
//! through the same handlers a window's requests take, and what it does: use an exit, be one, or
//! both at once, each over connections of its own.

mod account;
mod again;
mod answer;
mod audience;
pub(super) mod choices;
mod client;
mod exit;
mod follow;
mod held;
mod key;
mod peers;
mod route;

use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::prelude::{default_session_security_settings, Ratchet, SecBuffer};
use citadel_sdk::vpn::ExitEgress;
use citadel_vpn_helper_client::wire::Ended as HelperEnded;
use std::convert::Infallible;
use std::sync::Arc;

use super::protection::Protection;
use super::startup::{Peers, Startup};
use crate::kernel::CitadelWorkspaceService;
use again::Halt;
use answer::Acceptance;
use audience::Who;
use client::Using;
use held::Held;
use parking_lot::Mutex;
use route::Route;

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
        if let Some(line) = choices::stays_off(self.startup.client.is_some(), Some(ended)) {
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

/// Called as the agent starts.
pub(crate) fn start<T: IOInterface + Sync, R: Ratchet>(this: &CitadelWorkspaceService<T, R>) {
    let Some(unattended) = this.vpn_startup.clone() else {
        return;
    };
    let this = this.clone();
    drop(crate::rt::spawn(async move {
        let account = &unattended.startup.account;
        log::info!(target: "citadel", "[VPN] unattended: {} on {} ({:?})", account.username, account.server, unattended.then);
        if let Some(line) = choices::may_stay_blocked(unattended.startup.client.as_ref()) {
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
    let runs_client = unattended.startup.client.is_some();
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
    let named = Arc::new(tokio::sync::Notify::new());
    let offering = exit::offering_of(this, me)?;
    let serving = match &startup.exit {
        Some(exit) => {
            exit::publish_identity(this, me).await;
            let egress = (exit, unattended.egress.as_ref());
            let audience = (who.clone(), named.clone());
            Some(exit::serve_exit(this, me, egress, audience, &offering)?)
        }
        None => None,
    };
    let using = startup.client.as_ref();
    let using = using.map(|client| Using::new(client, &everyone, resuming));
    let using = using.transpose().map_err(Halt::Final)?;
    let follow = follow::follow(this, (me, settings), &mut route, (&who, &named), &offering);
    let halt = match using {
        None => follow.await,
        Some(using) => {
            let exits_too = serving.is_some();
            client::beside(follow, using.run(this, (me, settings), exits_too)).await
        }
    };
    // The egress holds the machine's device and rules: gone before another run makes them again.
    if let Some(serving) = serving {
        serving.abort();
        let _ended = serving.await;
    }
    Err(halt)
}

async fn deregister<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    unattended: &UnattendedVpn,
) -> Result<(), String> {
    let mut route = Route::open(this);
    account::deregister(&mut route, &unattended.startup, unattended.password.clone()).await
}
