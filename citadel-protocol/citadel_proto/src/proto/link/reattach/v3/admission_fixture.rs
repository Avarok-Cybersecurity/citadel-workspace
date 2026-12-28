//! What the admission tests share. The cryptography is a fake here, justified: these tests are
//! about which check runs, in which order, and what is consumed, not about the AEAD or signature.

use super::admission::{FirstUnknown, LinkKeys, Pending, ResumeHolds, ResumeKey};
use super::bucket::ResumeRate;
use super::chain::Challenge;
use super::given_up::GivenUp;
use super::wire::*;
use crate::proto::link::Millis;
use crate::proto::session_resume::ResumeToken;
use std::time::Duration;

pub(super) const DEVICE: [u8; 16] = [7; 16];
pub(super) const KEY: LinkName = LinkName::C2s {
    cid: 42,
    device: DEVICE,
};
/// The production value (Q16): 8 a minute.
pub(super) const RATE: ResumeRate = ResumeRate {
    burst: 8,
    per: Duration::from_secs(60),
};
pub(super) const T0: Millis = Millis(1_000);
/// An acknowledgement that names no resume, sealed under the fixture's version.
pub(super) const UNNAMED: (&GivenUp, u32) = (&NONE, 10);
const NONE: GivenUp = GivenUp::EMPTY;
/// The production seal deadline (`PRODUCTION_LINK_POLICY`): how long a Migrate freezes the chain.
pub(super) const FREEZE: Duration = Duration::from_secs(30);

/// The held session's keys, faked: the proof opens only over `answers`, and the signature
/// verifies when `signed`. Counts every AEAD and signature call.
pub(super) struct Keys {
    pub(super) latest: u32,
    pub(super) oldest_held: u32,
    pub(super) answers: Option<Challenge>,
    pub(super) signed: bool,
    pub(super) opened: usize,
    pub(super) verified: usize,
}

impl Keys {
    pub(super) fn over(c: Challenge) -> Self {
        Self {
            latest: 10,
            oldest_held: 0,
            answers: Some(c),
            signed: true,
            opened: 0,
            verified: 0,
        }
    }
    pub(super) fn junk() -> Self {
        Self {
            answers: None,
            ..Self::over(link(0))
        }
    }
}

impl LinkKeys for Keys {
    fn latest(&self) -> u32 {
        self.latest
    }
    fn oldest(&self) -> u32 {
        self.oldest_held
    }
    fn holds(&self, v: u32) -> bool {
        (self.oldest_held..=self.latest + 1).contains(&v)
    }
    fn opens(&mut self, link: Option<&Challenge>) -> bool {
        self.opened += 1;
        self.answers.is_some() && link.is_none_or(|c| Some(*c) == self.answers)
    }
    fn verifies(&mut self, _: &ResumeKey) -> bool {
        self.verified += 1;
        self.signed
    }
}

pub(super) fn link(seed: u8) -> Challenge {
    Challenge([seed; 32])
}

pub(super) fn frame(epoch: u64, attempt: u64, v: u32) -> Resume {
    let binding = ResumeBinding {
        link: KEY,
        epoch,
        attempt,
        mode: ResumeMode::Migrate,
        ratchet_version: v,
        path_nonce: [attempt as u8; 32],
        transport_binding: None,
        received: 0,
        resend_floor: 0,
        sent: 0,
        rekey_abandoned: false,
        resend_from: 0,
        sig_scheme: ResumeSigScheme::FnDsa512Pornin03,
        given_up: GivenUp::default(),
    };
    Resume {
        binding,
        proof: vec![epoch as u8],
        sig: vec![attempt as u8],
    }
}

/// A held session at link 0 (`link(0)`), issued at version 10, with its key registered, of a
/// client that names the resumes it gave up on.
pub(super) fn held(rate: ResumeRate) -> (ResumeHolds, ResumeToken) {
    held_as(rate, FirstUnknown::Theft)
}

/// [`held`], for a client that signed in as `first_unknown` says.
pub(super) fn held_as(rate: ResumeRate, first_unknown: FirstUnknown) -> (ResumeHolds, ResumeToken) {
    let token = ResumeToken::generate();
    let mut holds = ResumeHolds::new(Duration::from_secs(300), rate, FREEZE);
    holds.issue(KEY, token, link(0), 10, T0, first_unknown);
    let key = ResumeKey {
        scheme: ResumeSigScheme::FnDsa512Pornin03,
        verifying: vec![1],
    };
    assert!(holds.register_key(&KEY, &token, key.clone()));
    assert!(
        !holds.register_key(&KEY, &token, key),
        "a key is registered once"
    );
    (holds, token)
}

/// The commit installs `link(n + 1)` after a resume over link `n`, confirmed by `[attempt; 32]`.
pub(super) fn prepare(attempt: u64) -> impl FnOnce(&Challenge, u64) -> Option<Pending> {
    move |_, n| {
        Some(Pending {
            confirm: [attempt as u8; 32],
            next: link(n as u8 + 1),
            latest: 10,
        })
    }
}

pub(super) fn admit(
    holds: &mut ResumeHolds,
    f: &Resume,
    keys: &mut Keys,
) -> Result<u64, ResumeRefusal> {
    holds.admit(f, T0, keys, prepare(f.binding.attempt))
}

pub(super) fn resume_and_commit(holds: &mut ResumeHolds, epoch: u64, attempt: u64) -> Resume {
    let f = frame(epoch, attempt, 10);
    assert_eq!(
        admit(holds, &f, &mut Keys::over(link(epoch as u8))),
        Ok(epoch)
    );
    assert_eq!(
        holds.commit(&KEY, attempt, &[attempt as u8; 32]),
        Some(epoch + 1)
    );
    f
}
