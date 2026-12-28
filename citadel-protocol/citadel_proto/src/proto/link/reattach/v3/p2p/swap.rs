//! A route change of a P2P link is a resume (P2P.md §5): relayed to direct after a punch, direct
//! to relayed when the path dies, QUIC to TCP, each the same three frames on the new path. The
//! resumer's proof names the path it opens by `transport_binding`, the digest of the certificates
//! both ends of that path present (none for the server relay, which the link's ratchet alone
//! binds): a path spliced by anything in between shows the two ends different certificates, and
//! its proof is refused before anything is consumed. Pure: the caller draws the randomness and
//! carries the frames; [`answer_held`] alone locks the end it answers by.

use super::end::{LinkEnd, NewPath};
use super::keys::LinkRatchets;
#[cfg(not(target_family = "wasm"))]
use super::keys::ReadRatchets;
use crate::proto::link::reattach::v3::answer::{
    open_confirm, open_resumed, seal_confirm, seal_resumed, Resumed,
};
use crate::proto::link::reattach::v3::wire::{Resume, ResumeRefusal};
use crate::proto::link::Millis;
#[cfg(not(target_family = "wasm"))]
use crate::proto::peer::p2p_move_slot::MoveSlot;
use citadel_crypt::ratchets::Ratchet;
use citadel_io::NetworkError;
use sha3::{Digest, Sha3_256};

const TRANSPORT_DOMAIN: &[u8] = b"citadel/resume/p2p/v3/transport";

/// The certificates one path's two ends present, by role in the resume.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) struct PathCerts {
    pub(crate) resumer: [u8; 32],
    pub(crate) issuer: [u8; 32],
}

/// What a path's proof binds: its certificates' digest, or nothing for the server relay.
pub(crate) fn transport_binding(certs: Option<PathCerts>) -> Option<[u8; 32]> {
    certs.map(|certs| {
        Sha3_256::new()
            .chain_update(TRANSPORT_DOMAIN)
            .chain_update(certs.resumer)
            .chain_update(certs.issuer)
            .finalize()
            .into()
    })
}

/// The issuer's answer to an admitted resume, to write on the new path.
pub(crate) struct Answered {
    pub(crate) attempt: u64,
    pub(crate) sealed: Vec<u8>,
}

/// The issuer answers the peer's resume of a path it sees as `seen`; `received` is how many of
/// the link's frames it has, `r` and `confirm_nonce` fresh. Nothing is consumed until
/// [`confirmed`].
#[allow(clippy::too_many_arguments)]
pub(crate) fn answer<R: Ratchet>(
    end: &mut LinkEnd,
    frame: &Resume,
    seen: Option<PathCerts>,
    now: Millis,
    ratchets: &impl LinkRatchets<R>,
    received: u64,
    r: [u8; 32],
    confirm_nonce: [u8; 32],
) -> Result<Answered, ResumeRefusal> {
    let b = frame.binding;
    if b.transport_binding != transport_binding(seen) {
        return Err(ResumeRefusal::ProofInvalid);
    }
    end.admit(frame, now, ratchets, r, confirm_nonce)?;
    let resumed = Resumed {
        attempt: b.attempt,
        path_nonce: b.path_nonce,
        latest_version: ratchets.latest(),
        received,
        confirm_nonce,
        next_r: r,
    };
    let sealed = ratchets
        .at(b.ratchet_version)
        .and_then(|ratchet| seal_resumed(&ratchet, &resumed).ok());
    let Some(sealed) = sealed else {
        end.abandon(b.attempt);
        return Err(ResumeRefusal::OutsideWindow);
    };
    Ok(Answered {
        attempt: b.attempt,
        sealed,
    })
}

/// [`answer`] by the end `slot` holds, `None` when the link does not resume by proof. The
/// ratchets are read first and the end locked after (`ReadRatchets`): the end's lock is a leaf.
#[cfg(not(target_family = "wasm"))]
#[allow(clippy::too_many_arguments)]
pub(crate) fn answer_held<R: Ratchet>(
    slot: &MoveSlot,
    frame: &Resume,
    seen: Option<PathCerts>,
    now: Millis,
    held: &impl LinkRatchets<R>,
    received: u64,
    r: [u8; 32],
    confirm_nonce: [u8; 32],
) -> Option<Result<Answered, ResumeRefusal>> {
    let read = ReadRatchets::of(held, frame.binding.ratchet_version);
    slot.with_resumption(|end| {
        #[cfg(test)]
        admitting::run();
        answer(end, frame, seen, now, &read, received, r, confirm_nonce)
    })
}

/// The resumer reads the issuer's answer to `frame`: the confirmation to write on the new path,
/// and what the issuer has received. Its chain advances only here, once the answer is genuine.
pub(crate) fn resumed<R: Ratchet>(
    end: &mut LinkEnd,
    ratchet: &R,
    frame: &Resume,
    sealed: &[u8],
) -> Result<(Vec<u8>, Resumed), NetworkError> {
    let resumed = open_resumed(ratchet, sealed, &frame.binding)
        .ok_or_else(|| NetworkError::msg("not an answer to this resume"))?;
    let confirm = seal_confirm(ratchet, resumed.attempt, &resumed.confirm_nonce)?;
    end.advance(&frame.binding, &resumed.next_r, ratchet)?;
    Ok((confirm, resumed))
}

/// The issuer reads the confirmation on the new path: the resume commits, and the path is the
/// link's. `None` when it does not open under `ratchet`, the resume's version, or names another
/// attempt or nonce.
pub(crate) fn confirmed<R: Ratchet>(end: &mut LinkEnd, ratchet: &R, seal: &[u8]) -> Option<u64> {
    let (attempt, digest) = open_confirm(ratchet, seal)?;
    end.commit(attempt, &digest)
}

/// The resumer's frame opening a new path, bound to the certificates it sees there.
pub(crate) fn open_path<R: Ratchet>(
    end: &mut LinkEnd,
    ratchet: &R,
    certs: Option<PathCerts>,
    path: NewPath,
) -> Result<Resume, NetworkError> {
    let path = NewPath {
        transport_binding: transport_binding(certs),
        ..path
    };
    end.resume(ratchet, path)
}

/// A test's hook into [`answer_held`], run once while the end is locked.
#[cfg(test)]
pub(crate) mod admitting {
    pub(crate) static HOOK: std::sync::Mutex<Option<Box<dyn FnOnce() + Send>>> =
        std::sync::Mutex::new(None);

    pub(super) fn run() {
        let hook = HOOK.lock().ok().and_then(|mut hook| hook.take());
        if let Some(hook) = hook {
            hook()
        }
    }
}
