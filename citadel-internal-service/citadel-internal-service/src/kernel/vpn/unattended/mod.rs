//! The unattended VPN agent: the account the start-up file names, signed in by the agent itself
//! through the same handlers a window's requests take, and the role it runs.

mod answer;
mod choices;
#[cfg(unix)]
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
mod exit;
mod peers;
mod route;

use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::prelude::{default_session_security_settings, Ratchet, SecBuffer};
use std::sync::Arc;

use super::startup::{Role, Startup};
use crate::kernel::negotiation::ExitSays;
use crate::kernel::CitadelWorkspaceService;
use answer::{answer, Acceptance};
use route::Route;
use std::collections::BTreeSet;

/// A start-up file and the password its `password_file` held, read by the binary.
pub struct UnattendedVpn {
    pub startup: Startup,
    pub password: SecBuffer,
}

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

/// The running exit's users are now `users`: said again to each peer this changes.
fn say_users<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    me: u64,
    users: &BTreeSet<u64>,
) {
    if let Some(conn) = this.server_connection_map.write().get_mut(&me) {
        if let Some(exit) = conn.hellos.says().exit.clone() {
            let users = users.clone();
            conn.hellos.set_exit(Some(ExitSays { users, ..exit }));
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
        log::info!(target: "citadel", "[VPN] unattended: {} on {}", account.username, account.server);
        if let Err(why) = run(&this, &unattended).await {
            log::error!(target: "citadel", "[VPN] unattended: {why}; this account's VPN does not run");
        }
    }));
}

async fn run<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    unattended: &UnattendedVpn,
) -> Result<(), String> {
    let startup = &unattended.startup;
    let settings = default_session_security_settings();
    let mut route = Route::open(this);
    let me = peers::sign_in(&mut route, startup, unattended.password.clone()).await?;
    let mut acceptance = Acceptance::new(&startup.accept);
    let everyone = peers::everyone(&mut route, me).await?;
    for (cid, username) in &everyone {
        acceptance.learn(*cid, username);
    }
    let accepted = Arc::new(parking_lot::Mutex::new(acceptance));
    if let Some(on) = startup.vpn_relay {
        peers::forward_vpn(&mut route, me, on).await?;
    }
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
        Role::Exit(exit) => serve_exit(this, me, exit.clone(), accepted.clone())?,
        Role::RelayOnly => {}
    }
    let mut users = accepted.lock().cids().clone();
    loop {
        let Some(note) = route.next().await else {
            return Err("the agent dropped the account's route".into());
        };
        let reply = answer(&note, me, &mut accepted.lock(), settings);
        let now = accepted.lock().cids().clone();
        if now != users {
            say_users(this, me, &now);
            users = now;
        }
        if let Some(reply) = reply {
            route.tell(reply).await;
        }
    }
}

/// The exit, served until its egress ends; the reason is logged.
#[cfg(target_os = "linux")]
fn serve_exit<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    me: u64,
    exit: super::startup::ExitRole,
    accepted: Arc<parking_lot::Mutex<Acceptance>>,
) -> Result<(), String> {
    let port = citadel_sdk::vpn::os::NftEgress::new(exit.nft.clone())
        .map_err(|why| format!("{}: {why}", exit.nft.display()))?;
    let taps = {
        let sessions = this.server_connection_map.read();
        let conn = sessions.get(&me).ok_or("the session ended as it began")?;
        conn.vpn_taps.clone()
    };
    let users = accepted.lock().cids().clone();
    let offer = exit.offer(citadel_sdk::vpn::citadel_vpn::Audience::Named);
    say_exit(this, me, Some(ExitSays { offer, users }));
    let this = this.clone();
    drop(crate::rt::spawn(async move {
        match exit::serve(&exit, taps, accepted, port).await {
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
    _accepted: Arc<parking_lot::Mutex<Acceptance>>,
) -> Result<(), String> {
    Err("an exit runs on Linux only".into())
}
