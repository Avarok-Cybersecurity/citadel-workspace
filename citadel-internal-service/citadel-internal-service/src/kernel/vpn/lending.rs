//! Lending this computer's line from an agent without privilege (docs/plans/vpn/07-exit.md §7.13):
//! whether the computer can, and the exit itself on what its VPN helper sets up. The helper has
//! the exit up for as long as its connection lasts, so letting go of it here takes it down.

use std::path::PathBuf;

use citadel_vpn_helper_client::CannotShare;

/// Whether the helper behind `socket` could lend this computer's line now, or why not.
#[cfg(unix)]
pub(crate) async fn can_share(socket: Option<PathBuf>) -> Result<(), CannotShare> {
    let ask = move |socket: PathBuf| citadel_vpn_helper_client::can_share(&socket, helper::WITHIN);
    helper::asked(socket, ask).await
}

#[cfg(not(unix))]
pub(crate) async fn can_share(_socket: Option<PathBuf>) -> Result<(), CannotShare> {
    Err(CannotShare::NotOnThisSystem)
}

#[cfg(unix)]
#[path = "lending_helper.rs"]
pub(crate) mod helper;
