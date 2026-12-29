//! What becomes of an account's tunnel when the person signs the account out.

use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::prelude::Ratchet;

use super::tunnel::ask::Ask;
use crate::kernel::CitadelWorkspaceService;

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
pub(crate) fn signed_out<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
) {
    let mut tunnels = this.vpn_tunnels.lock();
    if let Some(tunnel) = tunnels.get_mut(&cid).filter(|t| !t.agent_ends_session) {
        match SIGNED_OUT {
            SignedOut::TurnsOff => {
                tunnel.turn_off();
                super::own_choice::changed(this, |traffic| traffic.signed_out(cid));
            }
            SignedOut::KeepsBlocking => tunnel.ask(Ask::SessionAway),
        }
    }
}
