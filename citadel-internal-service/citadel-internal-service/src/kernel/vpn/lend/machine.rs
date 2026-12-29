//! What lending asks of this computer: whether it can, the exit its helper sets up, its networks,
//! random bytes, and whether it slept.

use std::io;
use std::net::IpAddr;
use std::time::{Duration, SystemTime};

use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::vpn_offer::VpnCannotLend;
use citadel_sdk::prelude::Ratchet;
use citadel_sdk::vpn::citadel_vpn::OwnNetworks;
use citadel_sdk::vpn::exit_config::ExitRole;
use citadel_sdk::vpn::{ExitEgress, MachineNetworks, ThisMachine};
use tokio::time::Instant;

use super::rules;
use crate::kernel::vpn::lending;
use crate::kernel::vpn::start::helper_socket;
use crate::kernel::{CitadelWorkspaceService, Connection};

/// Whether the workspace server of session `cid` confirms members to a computer.
pub(super) fn confirms<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
) -> Result<(), VpnCannotLend> {
    let sessions = this.server_connection_map.read();
    let confirms = |conn: &Connection<R>| conn.hellos.says().server_confirms;
    match sessions.get(&cid).is_some_and(confirms) {
        true => Ok(()),
        false => Err(VpnCannotLend::WorkspaceTooOld),
    }
}

/// Whether this computer could lend its line to the workspace of session `cid` now.
pub(super) async fn can_lend<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
) -> Result<(), VpnCannotLend> {
    confirms(this, cid)?;
    #[cfg(feature = "test-seams")]
    if this.seams.vpn_line().is_some() {
        return Ok(());
    }
    let can = lending::can_share(helper_socket(this)).await;
    can.map_err(rules::reason)
}

/// The exit `role` asks for, up on this computer but offered to nobody yet.
pub(super) async fn open<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    role: &ExitRole,
) -> Result<Box<dyn ExitEgress>, VpnCannotLend> {
    #[cfg(feature = "test-seams")]
    if let Some(line) = this.seams.vpn_line() {
        return Ok(line);
    }
    #[cfg(unix)]
    {
        let opened = lending::helper::HelperExit::open(helper_socket(this), role, &HomeNetworks);
        let opened = opened.await.map_err(rules::reason)?;
        Ok(Box::new(opened))
    }
    #[cfg(not(unix))]
    {
        let _ = (this, role);
        Err(VpnCannotLend::NotOnThisSystem)
    }
}

/// This computer's networks, and all its provider gave the customer beside them.
pub(super) struct HomeNetworks;

impl MachineNetworks for HomeNetworks {
    fn own(&self) -> io::Result<OwnNetworks> {
        ThisMachine.own().map(|own| rules::widened(&own))
    }
}

/// Every network this computer is on, private ones too.
pub(super) fn networks() -> Result<Vec<(IpAddr, u8)>, VpnCannotLend> {
    let on_it = if_addrs::get_if_addrs().map_err(|why| {
        log::error!(target: "citadel", "[VPN] this computer's networks are unreadable: {why}");
        VpnCannotLend::Failed
    })?;
    let net = |i: if_addrs::Interface| match i.addr {
        if_addrs::IfAddr::V4(v4) => (IpAddr::V4(v4.ip), v4.prefixlen),
        if_addrs::IfAddr::V6(v6) => (IpAddr::V6(v6.ip), v6.prefixlen),
    };
    Ok(on_it.into_iter().map(net).collect())
}

pub(super) fn random() -> [u8; 2] {
    let bytes = uuid::Uuid::new_v4().into_bytes();
    [bytes[0], bytes[1]]
}

const LOOK_EVERY: Duration = Duration::from_secs(5);
/// More than a busy computer or a corrected clock makes of [`LOOK_EVERY`].
const ASLEEP: Duration = Duration::from_secs(60);

/// Whether the computer slept while `awake` passed on the clock that stops with it and `wall` on
/// the one that does not.
pub(super) fn asleep(awake: Duration, wall: Duration) -> bool {
    wall.saturating_sub(awake) >= ASLEEP
}

/// The clock that goes on while the computer sleeps.
fn wall<T, R: Ratchet>(this: &CitadelWorkspaceService<T, R>) -> SystemTime {
    let now = SystemTime::now();
    #[cfg(feature = "test-seams")]
    let now = now + this.seams.vpn_slept();
    #[cfg(not(feature = "test-seams"))]
    let _ = this;
    now
}

/// Returns once this computer has slept.
pub(super) async fn slept<T: IOInterface + Sync, R: Ratchet>(this: &CitadelWorkspaceService<T, R>) {
    loop {
        let (awake, before) = (Instant::now(), wall(this));
        tokio::time::sleep(LOOK_EVERY).await;
        // A clock set back says nothing of sleep.
        let passed = wall(this).duration_since(before);
        let passed = passed.unwrap_or(Duration::ZERO);
        if asleep(awake.elapsed(), passed) {
            return;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_computer_slept_when_only_the_wall_clock_went_on() {
        let secs = Duration::from_secs;
        assert!(asleep(secs(5), secs(65)));
        assert!(!asleep(secs(5), secs(64)), "a corrected clock");
        assert!(!asleep(secs(300), secs(300)), "a stopped process");
    }
}
