//! An app's session to another server is the app's traffic, not Citadel's own: while a VPN is on it
//! goes through it, whatever the person chose for Citadel, or it is refused.

use crate::kernel::apps::session::rules::Refusal;

/// Before the account `username` of an app's session makes its first connection.
#[cfg(feature = "vpn")]
pub(super) fn set_apart(username: &str) -> Result<(), Refusal> {
    use crate::kernel::vpn::own_egress::{app_signs_in, refuses_apps};
    let may = app_signs_in(citadel_sdk::types::user::username_to_cid(username));
    match (may, refuses_apps()) {
        (false, _) => Err(Refusal::Invalid),
        (true, true) => Err(Refusal::VpnOn),
        (true, false) => Ok(()),
    }
}

/// An agent built without VPN has none to hold it to.
#[cfg(not(feature = "vpn"))]
pub(super) fn set_apart(_username: &str) -> Result<(), Refusal> {
    Ok(())
}

#[cfg(test)]
#[cfg(all(unix, feature = "vpn"))]
#[path = "own_traffic_tests.rs"]
mod tests;
