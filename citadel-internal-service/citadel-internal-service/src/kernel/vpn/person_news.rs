//! What a person offers this account changed, or the account's agreement with them did: its
//! windows are told, and a tunnel through that person ends once it is not as agreed.

use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::prelude::Ratchet;
use citadel_sdk::vpn::citadel_vpn::RecordsOffer;

use super::people::{self, Terms};
use super::tunnel::ask::Ask;
use super::tunnel::ports::NotTaken;
use super::usable::offer_in;
use crate::kernel::CitadelWorkspaceService;

/// The terms of a person's offer, and what they state of records; `None`: no offer.
type Offered = Option<(Terms, RecordsOffer)>;

/// What `peer` offers session `cid` now.
pub(crate) fn offered<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    peer: u64,
) -> Offered {
    let sessions = this.server_connection_map.read();
    let heard = sessions.get(&cid)?.hellos.heard_from(peer);
    Some((
        people::terms_of(heard).ok()?,
        offer_in(heard.hello?)?.records,
    ))
}

/// `peer` said something, having offered `before`.
pub(crate) async fn heard<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    peer: u64,
    before: Offered,
) {
    if offered(this, cid, peer) != before {
        super::records_follow::follow(this, cid).await;
        hold_to_agreement(this, cid);
        super::windows::tell_offered(this, cid).await;
    }
}

/// Ends account `cid`'s tunnel if the person it goes through is not agreed to as they are now.
/// One who only stopped offering says so on the tunnel itself.
pub(crate) fn hold_to_agreement<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
) {
    let through = super::drive::tunnel_status(this, cid).and_then(|status| status.server);
    let Some(server) = through else {
        return;
    };
    let chosen = {
        let tunnels = this.vpn_tunnels.lock();
        tunnels.get(&cid).map(|tunnel| tunnel.settings.server)
    };
    let person = citadel_internal_service_types::vpn::VpnServerChoice::Person { cid: server };
    if chosen != Some(person) {
        return;
    }
    let agreed = super::start::agreed_to(this, cid, server);
    let mine = this.vpn_block.people.records(cid).borrow().clone();
    let vetted = {
        let sessions = this.server_connection_map.read();
        let conn = sessions.get(&cid);
        conn.map(|conn| people::vet((server, conn.hellos.heard_from(server)), &agreed, &mine))
    };
    if let Some(Err(NotTaken::Unusable(why))) = vetted {
        super::drive::ask_of(this, cid, Ask::NotAgreed { why });
    }
}
