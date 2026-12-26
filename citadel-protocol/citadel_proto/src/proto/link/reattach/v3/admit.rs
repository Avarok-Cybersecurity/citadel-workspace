//! The admission rule and the commit.

use super::consumed::digest;
use super::{Held, Link, LinkKeys, Pending, ResumeHolds, ResumeKey, ResumeTally, Tentative};
use crate::proto::link::reattach::v3::chain::Challenge;
use crate::proto::link::reattach::v3::excuses::same;
use crate::proto::link::reattach::v3::wire::{LinkName, Resume, ResumeMode, ResumeRefusal};
use crate::proto::link::Millis;
use std::time::Duration;

/// What a resume names, once the cheap checks have placed it.
enum Named {
    /// The current link, or the previous one while unacknowledged.
    Live(Link),
    /// A link before those: reuse if its proof opens and verifies.
    Old,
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
        let (grace, rate, freeze, window) = (self.grace, self.rate, self.freeze, self.lookahead);
        let tally = &mut self.tally;
        let held = self.held.get_mut(&session).ok_or(ResumeRefusal::NotHeld)?;
        if !held.bucket.take(rate, now) {
            held.refusals += 1;
            return Err(ResumeRefusal::RateLimited);
        }
        if held.dropped_at.is_some_and(|at| now >= at.after(grace)) {
            let _ = self.held.remove(&session);
            return Err(ResumeRefusal::GraceExpired);
        }
        if window.is_some_and(|w| {
            held.tentative
                .as_ref()
                .is_some_and(|t| now >= t.at.after(w))
        }) {
            held.tentative = None;
        }
        // What was sealed under a version the session holds no more is refused `OutsideWindow`
        // before it is looked up, so it need not be kept.
        let (oldest, latest) = (keys.oldest(), keys.latest());
        held.committed.keep_held(oldest, latest);
        held.given_up.keep_held(oldest, latest);
        let ahead = remembered(held, b.epoch, window);
        let verdict = match ahead {
            Some(link) => {
                Self::judge_live(held, frame, keys, link).map_err(|_| ResumeRefusal::UnknownEpoch)
            }
            None => Self::judge(held, frame, keys, tally),
        };
        let verdict = verdict.and_then(|link| Ok((link, digest(frame)?)));
        match verdict {
            Ok((link, digest)) => {
                let Some(pending) = prepare(&link.c, link.n) else {
                    held.refusals += 1;
                    return Err(ResumeRefusal::OutsideWindow);
                };
                // Proof over the remembered link: the answered attempt commits, as if its
                // confirmation had arrived, and the link it answered is consumed.
                if let Some(answered) = ahead.and_then(|_| held.tentative.take()) {
                    let _ = install(held, answered, tally);
                }
                held.last_attempt = Some(b.attempt);
                held.tentative = Some(Tentative {
                    attempt: b.attempt,
                    frozen_until: (b.mode == ResumeMode::Migrate).then(|| now.after(freeze)),
                    at: now,
                    abandoned: false,
                    next_n: link.n + 1,
                    pending,
                    frame: digest,
                    version: b.ratchet_version,
                    given_up: b.given_up,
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

    fn judge(
        held: &mut Held,
        frame: &Resume,
        keys: &mut impl LinkKeys,
        tally: &mut ResumeTally,
    ) -> Result<Link, ResumeRefusal> {
        let b = frame.binding;
        let named = named(held, b.epoch).ok_or(ResumeRefusal::UnknownEpoch)?;
        match named {
            Named::Live(link) => Self::judge_live(held, frame, keys, link),
            Named::Old => Self::judge_consumed(held, frame, keys, tally),
        }
    }

    /// The checks a resume over a link still admissible passes: the current one, the previous
    /// one while unacknowledged, or (P2P) the remembered next one.
    fn judge_live(
        held: &Held,
        frame: &Resume,
        keys: &mut impl LinkKeys,
        link: Link,
    ) -> Result<Link, ResumeRefusal> {
        let b = frame.binding;
        let key = scheme_key(held, frame)?;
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
        let matches = held.tentative.as_ref().is_some_and(|t| {
            !t.abandoned && t.attempt == attempt && same(&t.pending.confirm, confirm)
        });
        if !matches {
            return None;
        }
        let tentative = held.tentative.take()?;
        Some(install(held, tentative, &mut self.tally))
    }

    /// `attempt`'s path did not confirm within the seal deadline: nothing consumed, and no
    /// confirmation commits it any more. A P2P end keeps its next link admissible for the
    /// lookahead window: the resumer may have read the answer and advanced (P2P.md §6).
    pub(crate) fn abandon(&mut self, session: &LinkName, attempt: u64) {
        let keep = self.lookahead.is_some();
        if let Some(held) = self.held.get_mut(session) {
            if held
                .tentative
                .as_ref()
                .is_some_and(|t| t.attempt == attempt)
            {
                match held.tentative.as_mut() {
                    Some(t) if keep => t.abandoned = true,
                    _ => held.tentative = None,
                }
            }
        }
    }
}

pub(super) fn scheme_key<'a>(
    held: &'a Held,
    frame: &Resume,
) -> Result<&'a ResumeKey, ResumeRefusal> {
    held.key
        .as_ref()
        .filter(|key| key.scheme == frame.binding.sig_scheme)
        .ok_or(ResumeRefusal::SchemeMismatch)
}

/// With a lookahead (P2P), the next link of the one answered attempt, when `n` names it: exactly
/// one past the current link, which nothing else admits. Expired ones are dropped before this.
fn remembered(held: &Held, n: u64, window: Option<Duration>) -> Option<Link> {
    window?;
    if named(held, n).is_some() {
        return None;
    }
    let t = held.tentative.as_ref()?;
    (t.next_n == n && n == held.current.n + 1).then_some(Link {
        n,
        c: t.pending.next,
        issued_at: t.pending.latest,
    })
}

/// `tentative` commits: the link it answered is consumed and its successor becomes current. Its
/// frame is known from here on, and so is every resume it names.
fn install(held: &mut Held, tentative: Tentative, tally: &mut ResumeTally) -> u64 {
    let n = tentative.next_n;
    held.current = Link {
        n,
        c: tentative.pending.next,
        issued_at: tentative.pending.latest,
    };
    held.previous = None;
    let _ = held.committed.add(tentative.frame, tentative.version, None);
    tally.evicted += held.names(&tentative.given_up, tentative.version);
    held.dropped_at = None;
    n
}
