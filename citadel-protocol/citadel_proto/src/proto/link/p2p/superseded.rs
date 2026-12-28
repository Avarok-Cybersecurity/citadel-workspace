//! A key exchange a peer starts while this end holds their link parked for it (P2P.md §6.3).
//!
//! An end that still has the link resumes it and starts no exchange, so an exchange from the
//! device the link was made with says that device lost it. Its first stage is signed by that
//! device's key and checked against the pin (`kex_auth`), which the server cannot do in its
//! place. The parked link ends here and is reported, and the exchange makes the next one; else the
//! peer would be refused until the park's grace is over. A link that runs, one another device of
//! the account made, and one made or asked for unsigned are left alone.

use super::unresumed::end;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::peer::kex_auth::PeerKexIdentity;
use crate::proto::session::CitadelSession;
use citadel_crypt::ratchets::Ratchet;

/// Whether an exchange signed by `dialler` replaces a link made with `made_with`.
fn replaces(parked: bool, made_with: Option<&PeerKexIdentity>, dialler: &PeerKexIdentity) -> bool {
    parked && matches!(dialler, PeerKexIdentity::Signed { .. }) && made_with == Some(dialler)
}

/// Ends the parked link with `peer_cid` if the exchange `dialler` signed replaces it.
pub(crate) fn end_if_replaced<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    peer_cid: u64,
    dialler: &PeerKexIdentity,
) {
    let Some(path) = super::resume_relayed::path_of(session, peer_cid) else {
        return;
    };
    let made_with = path.move_slot().peer_identity();
    if !replaces(path.is_parked(), made_with.as_ref(), dialler) {
        return;
    }
    // The answer this end gave the dial goes with the exchange, not with the link that ends.
    let password = inner_state!(session.state_container)
        .get_session_password(peer_cid)
        .cloned();
    log::info!(target: "citadel", "{peer_cid} dials anew: the link held for it ends");
    not_told(session, peer_cid);
    end(session, peer_cid);
    if let Some(password) = password {
        inner_mut_state!(session.state_container)
            .peer_keys
            .store_password(peer_cid, password);
    }
}

/// The peer dialled because it has the held link no more, so it is not told that link ends. Told,
/// the server would also take down the routes it just forged for the peer's dial: it cannot tell
/// which connection the notice names when the peer's session is newer than the link.
fn not_told<R: Ratchet, T: PlatformOps>(session: &CitadelSession<R, T>, peer_cid: u64) {
    let mut state = inner_mut_state!(session.state_container);
    let held = state.active_virtual_connections.get_mut(&peer_cid);
    if let Some(endpoint) = held.and_then(|held| held.endpoint_container.as_mut()) {
        drop(endpoint.take_p2p_disconnect_notifier());
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use citadel_user::device_cert::DeviceId;

    fn signed(key: u8, device: Option<DeviceId>) -> PeerKexIdentity {
        PeerKexIdentity::Signed {
            identity_key: vec![key],
            device,
        }
    }

    #[test]
    fn the_device_the_link_was_made_with_replaces_it() {
        for device in [None, Some([7; 16])] {
            let who = signed(1, device);
            assert!(replaces(true, Some(&who), &who));
        }
    }

    #[test]
    fn a_running_link_is_left_alone() {
        let who = signed(1, None);
        assert!(!replaces(false, Some(&who), &who));
    }

    #[test]
    fn another_identity_or_device_leaves_it_alone() {
        let made_with = signed(1, Some([7; 16]));
        for other in [
            signed(2, Some([7; 16])),
            signed(1, Some([8; 16])),
            signed(1, None),
        ] {
            assert!(!replaces(true, Some(&made_with), &other));
        }
    }

    #[test]
    fn an_unsigned_exchange_or_link_proves_nothing() {
        let unsigned = PeerKexIdentity::Unsigned;
        assert!(!replaces(true, Some(&unsigned), &unsigned));
        assert!(!replaces(true, None, &signed(1, None)));
    }
}
