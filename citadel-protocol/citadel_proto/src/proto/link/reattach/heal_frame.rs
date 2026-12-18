//! The v2 reattach a heal attempt sends: its binding over the session's journal, sealed with the
//! session's keys.

use super::heal::{failed, Failure};
use super::heal_event::HealFailure;
use super::{seal_proof, Integrity, Reattach, ReattachBinding};
use crate::proto::endpoint_crypto_accessor::EndpointCryptoAccessor;
use crate::proto::link::journal::resume::ClientJournal;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::session::CitadelSession;
use crate::proto::session_resume::ResumeToken;
use citadel_crypt::ratchets::Ratchet;

/// A v2 reattach for attempt `attempt`, sealed with the session's keys, the ratchet that sealed
/// it, and the integrity its answer is checked under.
pub(crate) fn reattach_frame<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    cid: u64,
    token: &ResumeToken,
    attempt: u64,
    journal: &ClientJournal,
) -> Result<(Reattach, R, Integrity), Failure> {
    EndpointCryptoAccessor::C2S(session.state_container.clone())
        .borrow_hr(None, |ratchet, state| {
            // The server's version, as its login announced it.
            let integrity = Integrity::with_peer(state.adjacent_protocol_version);
            let binding = ReattachBinding {
                cid,
                attempt,
                ratchet_version: ratchet.version(),
                received: journal.received,
                resend_floor: journal.resend_floor,
                sent: journal.sent,
                rekey_abandoned: journal.rekey_abandoned,
            };
            seal_proof(ratchet, integrity, &binding, token)
                .map(|proof| (Reattach { binding, proof }, ratchet.clone(), integrity))
        })
        .map_err(failed(HealFailure::Local))?
        .map_err(failed(HealFailure::Local))
}
