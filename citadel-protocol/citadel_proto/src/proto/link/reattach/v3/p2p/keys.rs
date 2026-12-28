//! An end of a P2P link as the issuer of its peer's chain (P2P.md §2): the keys admission asks
//! for ([`LinkKeys`]), read from the link's P2P ratchet, and what a commit installs.

use super::link::P2pLink;
use crate::proto::link::reattach::v3::admission::{LinkKeys, Pending, ResumeKey};
use crate::proto::link::reattach::v3::answer::confirm_digest;
use crate::proto::link::reattach::v3::chain::{exported_for_pair, Challenge};
use crate::proto::link::reattach::v3::transcript::{proof_opens, verifies};
use crate::proto::link::reattach::v3::wire::Resume;
use crate::proto::link::ResponderId;
use crate::proto::session_resume::ResumeToken;
use citadel_crypt::ratchets::Ratchet;

/// The versions of a link's P2P ratchet an end holds.
pub(crate) trait LinkRatchets<R: Ratchet> {
    /// The latest usable version, `L`.
    fn latest(&self) -> u32;
    /// The oldest version still held.
    fn oldest(&self) -> u32;
    /// Version `v`, while held.
    fn at(&self, v: u32) -> Option<R>;
}

/// The two values of a link's P2P ratchet one presented frame's admission reads: version `v`
/// and the latest. Read before the link's end is locked, never under it: that lock is a leaf. A
/// send holds the session's state while it asks whether the link resumes by proof, which locks
/// the end, so reading the ratchets (the session's state) under the end deadlocked against it.
#[cfg(not(target_family = "wasm"))]
pub(crate) struct ReadRatchets<R> {
    v: u32,
    at_v: Option<R>,
    latest: u32,
    oldest: u32,
}

#[cfg(not(target_family = "wasm"))]
impl<R: Ratchet> ReadRatchets<R> {
    pub(crate) fn of(ratchets: &impl LinkRatchets<R>, v: u32) -> Self {
        Self {
            v,
            at_v: ratchets.at(v),
            latest: ratchets.latest(),
            oldest: ratchets.oldest(),
        }
    }
}

#[cfg(not(target_family = "wasm"))]
impl<R: Ratchet> LinkRatchets<R> for ReadRatchets<R> {
    fn latest(&self) -> u32 {
        self.latest
    }

    fn oldest(&self) -> u32 {
        self.oldest
    }

    fn at(&self, v: u32) -> Option<R> {
        self.at_v.clone().filter(|_| v == self.v)
    }
}

/// The issuer's keys for one presented `frame`: the version it names, read once.
pub(crate) struct IssuerKeys<'a, R> {
    frame: &'a Resume,
    issuer: ResponderId,
    token: ResumeToken,
    at_v: Option<R>,
    latest: u32,
    oldest: u32,
}

impl<'a, R: Ratchet> IssuerKeys<'a, R> {
    pub(crate) fn read(
        ratchets: &impl LinkRatchets<R>,
        issuer: ResponderId,
        token: ResumeToken,
        frame: &'a Resume,
    ) -> Self {
        Self {
            frame,
            issuer,
            token,
            at_v: ratchets.at(frame.binding.ratchet_version),
            latest: ratchets.latest(),
            oldest: ratchets.oldest(),
        }
    }

    /// What a commit over link `n` installs: link `n + 1`, from the fresh `r` the answer carries
    /// sealed under the resume's version, and the confirmation the new path must present. Declines
    /// when that version is no longer held. Owns what it needs, so admission may hold the keys.
    pub(crate) fn preparer(
        &self,
        link: &P2pLink,
        r: [u8; 32],
        confirm_nonce: [u8; 32],
    ) -> impl FnOnce(&Challenge, u64) -> Option<Pending> {
        let s_v = self.at_v.as_ref();
        let s_v = s_v.and_then(|ratchet| exported_for_pair(ratchet, &link.ids()).ok());
        let (v, latest) = (self.frame.binding.ratchet_version, self.latest);
        move |answered, n| {
            Some(Pending {
                confirm: confirm_digest(&confirm_nonce),
                next: answered.next(n + 1, v, &r, &s_v?),
                latest,
            })
        }
    }
}

impl<R: Ratchet> LinkKeys for IssuerKeys<'_, R> {
    fn latest(&self) -> u32 {
        self.latest
    }

    fn oldest(&self) -> u32 {
        self.oldest
    }

    fn holds(&self, v: u32) -> bool {
        v == self.frame.binding.ratchet_version && self.at_v.is_some()
    }

    fn opens(&mut self, link: Option<&Challenge>) -> bool {
        let f = self.frame;
        self.at_v.as_ref().is_some_and(|ratchet| {
            proof_opens(
                ratchet,
                &self.issuer,
                &f.binding,
                &self.token,
                link,
                &f.proof,
            )
        })
    }

    fn verifies(&mut self, key: &ResumeKey) -> bool {
        verifies(key, &self.frame.binding, &self.frame.proof, &self.frame.sig)
    }
}
