//! The server's part: the wish as it stands for one session, and what it writes beside that
//! session's stages.

use super::none_given;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::session::CitadelSession;
use citadel_crypt::ratchets::Ratchet;
use citadel_wire::nat_identification::NatType;
use std::net::SocketAddr;
use std::sync::atomic::{AtomicBool, Ordering};

/// One session's wish, gone with it. Never logged.
#[derive(Default)]
pub(crate) struct Withheld(AtomicBool);

impl Withheld {
    pub(crate) fn set(&self, withhold: bool) {
        self.0.store(withhold, Ordering::SeqCst);
    }

    /// `seen` as this member lets others have it.
    fn given(&self, seen: (SocketAddr, NatType)) -> (SocketAddr, NatType) {
        match self.0.load(Ordering::SeqCst) {
            true => none_given(),
            false => seen,
        }
    }
}

/// Where other members are told `session`'s member is, and behind which NAT; `None` before it
/// reported one.
pub(crate) fn given<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
) -> Option<(SocketAddr, NatType)> {
    let nat = session.adjacent_nat_type.clone()?;
    Some(session.address_withheld.given((session.remote_peer, nat)))
}
