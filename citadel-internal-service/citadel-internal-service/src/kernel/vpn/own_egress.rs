//! What is known of the agent's own traffic in this process ([`OwnTraffic`]), and which of it this
//! system can hold to the tunnel. On Linux each socket is kept to its side (`own_door`). Elsewhere
//! there is no such means, so nothing is promised to go through the tunnel: what an app or the
//! person asks for beyond that is refused.

use std::sync::LazyLock;

use parking_lot::Mutex;

use super::own_traffic::OwnTraffic;

/// Whether this system can hold a connection of the agent's own to the tunnel.
pub(crate) const CAN_INCLUDE_CITADEL: bool = cfg!(target_os = "linux");

static TRAFFIC: LazyLock<Mutex<OwnTraffic>> = LazyLock::new(Mutex::default);

/// Notes a `change`, which every connection made from here on follows. Whether it changed anything.
pub(super) fn note(change: impl FnOnce(&mut OwnTraffic)) -> bool {
    let mut traffic = TRAFFIC.lock();
    let before = traffic.clone();
    change(&mut traffic);
    *traffic != before
}

pub(super) fn traffic<T>(ask: impl FnOnce(&OwnTraffic) -> T) -> T {
    ask(&TRAFFIC.lock())
}

/// An app signs in as `cid`, on a server of its own. False when it may not: a VPN runs over that
/// account's link.
pub(crate) fn app_signs_in(cid: u64) -> bool {
    TRAFFIC.lock().app(cid)
}

/// Account `cid` is on the server `host`, or is about to join it: noted before it is dialled.
pub(crate) fn on_server(cid: u64, host: &str) {
    TRAFFIC.lock().on_server(cid, host.to_string());
}

/// Whether an app's session to another server cannot be made now: a tunnel is on, or a block, and
/// this system cannot hold the session to it.
pub(crate) fn refuses_apps() -> bool {
    !CAN_INCLUDE_CITADEL && citadel_io::egress::restricted()
}
