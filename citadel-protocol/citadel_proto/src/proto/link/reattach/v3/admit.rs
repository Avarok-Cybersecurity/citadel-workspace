//! The admission rule and the commit.

use super::{Held, Link, LinkKeys, Pending, ResumeHolds, Tentative};
use crate::proto::link::reattach::v3::chain::Challenge;
use crate::proto::link::reattach::v3::wire::{LinkName, Resume, ResumeMode, ResumeRefusal};
use crate::proto::link::Millis;
use citadel_user::serialization::SyncIO;
use sha3::{Digest, Sha3_256};

/// What a resume names, once the cheap checks have placed it.
enum Named {
    /// The current link, or the previous one while unacknowledged.
    Live(Link),
    /// A link before those: reuse if its proof opens and verifies.
    Old,
}

fn digest(frame: &Resume) -> [u8; 32] {
    let bytes = frame.serialize_to_vector().unwrap_or_default();
    Sha3_256::digest(bytes).into()
}

/// Constant-time equality.
fn same(a: &[u8; 32], b: &[u8; 32]) -> bool {
    a.iter().zip(b).fold(0u8, |diff, (a, b)| diff | (a ^ b)) == 0
}

fn named(held: &Held, n: u64) -> Option<Named> {
    let previous = held.previous.filter(|link| link.n == n);
    match n {
        n if n == held.current.n => Some(Named::Live(held.current)),
        _ if previous.is_some() => previous.map(Named::Live),
        n if n < held.current.n => Some(Named::Old),
        _ => None,
    }
}

impl ResumeHolds {
    /// The current link, the unacknowledged previous one, and whether a rekey is held (for the
    /// two-node rig's tests, which build only multi-threaded).
    #[cfg(all(
        test,
        feature = "localhost-testing",
        feature = "multi-threaded",
        not(target_family = "wasm")
    ))]
    pub(crate) fn chain(&self, key: &LinkName) -> Option<(u64, Option<u64>, bool)> {
        let held = self.held.get(key)?;
        Some((
            held.current.n,
            held.previous.map(|l| l.n),
            held.rotation_held,
        ))
    }

    /// Admits `frame` at `now` as the session's one tentative path, returning the index of the
    /// link it answered; `prepare` makes what its commit installs from that link, `None` when the
    /// session's keys cannot extend the chain (refused `OutsideWindow`). Nothing is
    /// consumed here. A refusal never ends the session, except `TheftSuspected`, after which the
    /// caller ends it and revokes the device's resume credential.
    pub(crate) fn admit(
        &mut self,
        frame: &Resume,
        now: Millis,
        keys: &mut impl LinkKeys,
        prepare: impl FnOnce(&Challenge, u64) -> Option<Pending>,
    ) -> Result<u64, ResumeRefusal> {
        let b = frame.binding;
        let session = b.link;
        let (grace, rate, freeze) = (self.grace, self.rate, self.freeze);
        let held = self.held.get_mut(&session).ok_or(ResumeRefusal::NotHeld)?;
        if !held.bucket.take(rate, now) {
            held.refusals += 1;
            return Err(ResumeRefusal::RateLimited);
        }
        if held.dropped_at.is_some_and(|at| now >= at.after(grace)) {
            let _ = self.held.remove(&session);
            return Err(ResumeRefusal::GraceExpired);
        }
        let verdict = Self::judge(held, frame, keys);
        match verdict {
            Ok(link) => {
                let Some(pending) = prepare(&link.c, link.n) else {
                    held.refusals += 1;
                    return Err(ResumeRefusal::OutsideWindow);
                };
                held.last_attempt = Some(b.attempt);
                held.tentative = Some(Tentative {
                    attempt: b.attempt,
                    frozen_until: (b.mode == ResumeMode::Migrate).then(|| now.after(freeze)),
                    next_n: link.n + 1,
                    pending,
                    frame: digest(frame),
                });
                Ok(link.n)
            }
            Err(ResumeRefusal::TheftSuspected) => {
                let _ = self.held.remove(&session);
                Err(ResumeRefusal::TheftSuspected)
            }
            Err(refusal) => {
                held.refusals += 1;
                Err(refusal)
            }
        }
    }

    fn judge(held: &Held, frame: &Resume, keys: &mut impl LinkKeys) -> Result<Link, ResumeRefusal> {
        let b = frame.binding;
        let named = named(held, b.epoch).ok_or(ResumeRefusal::UnknownEpoch)?;
        let key = held
            .key
            .as_ref()
            .filter(|key| key.scheme == b.sig_scheme)
            .ok_or(ResumeRefusal::SchemeMismatch)?;
        match named {
            Named::Old => {
                if held.committed.contains(&digest(frame)) {
                    return Err(ResumeRefusal::StaleAttempt);
                }
                if !keys.holds(b.ratchet_version) {
                    return Err(ResumeRefusal::OutsideWindow);
                }
                if keys.opens(None) && keys.verifies(key) {
                    return Err(ResumeRefusal::TheftSuspected);
                }
                Err(ResumeRefusal::UnknownEpoch)
            }
            Named::Live(link) => {
                if held.last_attempt.is_some_and(|last| b.attempt <= last) {
                    return Err(ResumeRefusal::StaleAttempt);
                }
                let v = b.ratchet_version;
                let latest = keys.latest();
                if v < link.issued_at || v > latest.saturating_add(1) || !keys.holds(v) {
                    return Err(ResumeRefusal::OutsideWindow);
                }
                if !keys.opens(Some(&link.c)) || !keys.verifies(key) {
                    return Err(ResumeRefusal::ProofInvalid);
                }
                Ok(link)
            }
        }
    }

    /// The new path confirmed `H(confirm_nonce)` for `attempt`: the swap commits. The answered
    /// link is consumed and its successor becomes current, whichever link was current: a resume
    /// over the unacknowledged previous link replaces the successor a rekey issued, which that
    /// client had not received. The commit acknowledges the new link. Returns its index, or
    /// `None` when nothing tentative matches.
    pub(crate) fn commit(
        &mut self,
        session: &LinkName,
        attempt: u64,
        confirm: &[u8; 32],
    ) -> Option<u64> {
        let held = self.held.get_mut(session)?;
        let matches = held
            .tentative
            .as_ref()
            .is_some_and(|t| t.attempt == attempt && same(&t.pending.confirm, confirm));
        if !matches {
            return None;
        }
        let tentative = held.tentative.take()?;
        let n = tentative.next_n;
        held.current = Link {
            n,
            c: tentative.pending.next,
            issued_at: tentative.pending.latest,
        };
        held.previous = None;
        let _ = held.committed.insert(tentative.frame);
        held.dropped_at = None;
        Some(n)
    }

    /// `attempt`'s path did not confirm within the seal deadline: dropped, nothing consumed.
    pub(crate) fn abandon(&mut self, session: &LinkName, attempt: u64) {
        if let Some(held) = self.held.get_mut(session) {
            if held
                .tentative
                .as_ref()
                .is_some_and(|t| t.attempt == attempt)
            {
                held.tentative = None;
            }
        }
    }
}
