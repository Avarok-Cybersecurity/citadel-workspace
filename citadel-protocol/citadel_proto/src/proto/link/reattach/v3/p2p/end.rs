//! One end of a resumable P2P link (P2P.md §2, §3): the chain it issued to its peer, by which it
//! admits the peer's resumes, and the chain its peer issued to it, by which it resumes. Held in
//! memory only, beside the link's ratchet, and lost with it.

use super::keys::{IssuerKeys, LinkRatchets};
use super::link::P2pLink;
use crate::proto::link::reattach::v3::admission::{FirstUnknown, ResumeHolds, ResumeKey};
use crate::proto::link::reattach::v3::bucket::ResumeRate;
use crate::proto::link::reattach::v3::chain::{exported_for_pair, Challenge};
use crate::proto::link::reattach::v3::client::ClientResume;
use crate::proto::link::reattach::v3::given_up::GivenUp;
use crate::proto::link::reattach::v3::heal::SUPERSEDED;
use crate::proto::link::reattach::v3::transcript::{seal_proof, sign, SigningKey};
use crate::proto::link::reattach::v3::wire::{
    LinkName, Resume, ResumeBinding, ResumeMode, ResumeRefusal, ResumeSigScheme, Side,
};
use crate::proto::link::{Millis, ResponderId};
use crate::proto::session_resume::ResumeToken;
use citadel_crypt::ratchets::Ratchet;
use citadel_io::NetworkError;
use serde::{Deserialize, Serialize};
use std::time::Duration;

/// What an end sends its peer once, sealed under the link's P2P ratchet: the first link of the
/// chain it issued, the token that chain is held under, and the key the end resumes with.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct P2pResumeOffer {
    pub(crate) c0: [u8; 32],
    pub(crate) token: [u8; 32],
    pub(crate) key: ResumeKey,
}

/// What a new path is, as the end opening it knows it.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) struct NewPath {
    pub(crate) mode: ResumeMode,
    pub(crate) path_nonce: [u8; 32],
    pub(crate) transport_binding: Option<[u8; 32]>,
    pub(crate) received: u64,
    pub(crate) resend_floor: u64,
    pub(crate) sent: u64,
    pub(crate) rekey_abandoned: bool,
    pub(crate) resend_from: u64,
}

/// What makes a link end: the node's grace and resume rate, and what it draws for its offer.
pub(crate) struct EndTerms {
    pub(crate) grace: Duration,
    /// How long an answered resume waits for its confirmation; with the grace, how long its next
    /// link stays admissible once the confirmation is lost (P2P.md §6, "Lost confirmation").
    pub(crate) seal_deadline: Duration,
    pub(crate) rate: ResumeRate,
    /// The first link of the chain this end issues, and the token it holds that chain under.
    pub(crate) c0: Challenge,
    pub(crate) token: ResumeToken,
    /// This end's latest P2P ratchet version when it issues `c0`.
    pub(crate) latest: u32,
    /// This end's resume keypair, for the chain it resumes by.
    pub(crate) keys: (ResumeKey, SigningKey),
    pub(crate) now: Millis,
}

/// The chain this end resumes by, once its peer's offer arrived.
struct Resuming {
    state: ClientResume,
    token: ResumeToken,
}

/// This end's two chains of one link.
pub(crate) struct LinkEnd {
    link: P2pLink,
    side: Side,
    /// The id this end issues under, and the one its peer issues under: identity-key digests.
    own: ResponderId,
    peer: ResponderId,
    issued: ResumeHolds,
    token: ResumeToken,
    signing: Option<SigningKey>,
    scheme: ResumeSigScheme,
    resuming: Option<Resuming>,
    attempt: u64,
}

impl LinkEnd {
    /// `side`'s end of `link`, and the offer it sends its peer once (P2P.md §3, Issue).
    pub(crate) fn new(
        link: P2pLink,
        side: Side,
        (own, peer): (ResponderId, ResponderId),
        terms: EndTerms,
    ) -> (Self, P2pResumeOffer) {
        let (key, signing) = terms.keys;
        let lookahead = terms.seal_deadline + terms.grace;
        let issued = ResumeHolds::new(terms.grace, terms.rate, terms.seal_deadline);
        let mut issued = issued.with_lookahead(lookahead);
        let peers = link.chain(side.other());
        // A peer names no resume it gave up on, and none is excused: as on every link before
        // `GIVEN_UP_SINCE`, an unknown valid proof over a consumed link ends it.
        let first = FirstUnknown::Theft;
        issued.issue(peers, terms.token, terms.c0, terms.latest, terms.now, first);
        let offer = P2pResumeOffer {
            c0: terms.c0.0,
            token: terms.token.to_bytes(),
            key: key.clone(),
        };
        let end = Self {
            link,
            side,
            own,
            peer,
            issued,
            token: terms.token,
            signing: Some(signing),
            scheme: key.scheme,
            resuming: None,
            attempt: 0,
        };
        (end, offer)
    }

    fn peers_chain(&self) -> LinkName {
        self.link.chain(self.side.other())
    }

    /// The peer's offer: its key registers against the chain this end issued, and its first
    /// link starts the chain this end resumes by. Accepted once.
    pub(crate) fn accept(&mut self, offer: P2pResumeOffer) -> bool {
        let peers = self.peers_chain();
        if !self.issued.register_key(&peers, &self.token, offer.key) {
            return false;
        }
        let Some(signing) = self.signing.take() else {
            return false;
        };
        self.resuming = Some(Resuming {
            state: ClientResume::new(self.peer, Challenge(offer.c0), self.scheme, signing),
            token: ResumeToken::from_bytes(offer.token),
        });
        true
    }

    /// A resume of the link for `path`, sealed under this end's live `ratchet`.
    pub(crate) fn resume<R: Ratchet>(
        &mut self,
        ratchet: &R,
        path: NewPath,
    ) -> Result<Resume, NetworkError> {
        let resuming = self
            .resuming
            .as_mut()
            .ok_or_else(|| NetworkError::msg("the peer issued this end no chain yet"))?;
        let attempts = &mut self.attempt;
        let (attempt, epoch, answers) = resuming.state.ask(path.mode, || {
            *attempts += 1;
            *attempts
        });
        let state = &resuming.state;
        let binding = ResumeBinding {
            link: self.link.chain(self.side),
            epoch,
            attempt,
            mode: path.mode,
            ratchet_version: ratchet.version(),
            path_nonce: path.path_nonce,
            transport_binding: path.transport_binding,
            received: path.received,
            resend_floor: path.resend_floor,
            sent: path.sent,
            rekey_abandoned: path.rekey_abandoned,
            resend_from: path.resend_from,
            sig_scheme: state.scheme,
            given_up: GivenUp::default(),
        };
        let proof = seal_proof(ratchet, &state.server, &binding, &resuming.token, &answers)?;
        let sig = sign(&state.signing, &binding, &proof)?;
        Ok(Resume {
            binding,
            proof,
            sig,
        })
    }

    /// The peer's resume, as the issuer of its chain; `r` and `confirm_nonce` are what the answer
    /// will carry (drawn by the caller). Nothing is consumed until [`Self::commit`].
    pub(crate) fn admit<R: Ratchet>(
        &mut self,
        frame: &Resume,
        now: Millis,
        ratchets: &impl LinkRatchets<R>,
        r: [u8; 32],
        confirm_nonce: [u8; 32],
    ) -> Result<u64, ResumeRefusal> {
        let mut keys = IssuerKeys::read(ratchets, self.own, self.token, frame);
        let prepare = keys.preparer(&self.link, r, confirm_nonce);
        self.issued.admit(frame, now, &mut keys, prepare)
    }

    /// The peer's admitted `attempt` will not be confirmed: its path is gone.
    pub(crate) fn abandon(&mut self, attempt: u64) {
        self.issued.abandon(&self.peers_chain(), attempt);
    }

    /// The peer's path confirmed `H(confirm_nonce)` for `attempt`: its resume commits.
    pub(crate) fn commit(&mut self, attempt: u64, confirm: &[u8; 32]) -> Option<u64> {
        self.issued.commit(&self.peers_chain(), attempt, confirm)
    }

    /// This end's resume `b` was answered: its next link, from the `r` the peer answered with, under
    /// `ratchet`, the version the resume and its answer were sealed under. Returns its index.
    pub(crate) fn advance<R: Ratchet>(
        &mut self,
        b: &ResumeBinding,
        r: &[u8; 32],
        ratchet: &R,
    ) -> Result<u64, NetworkError> {
        let state = &mut self
            .resuming
            .as_mut()
            .ok_or_else(|| NetworkError::msg("the peer issued this end no chain"))?
            .state;
        let answered = state
            .answered(b)
            .ok_or_else(|| NetworkError::msg(SUPERSEDED))?;
        let n = b.epoch + 1;
        let s_v = exported_for_pair(ratchet, &self.link.ids())?;
        let _ = state.advance(b, answered.next(n, ratchet.version(), r, &s_v));
        Ok(n)
    }

    /// The index of the peer's chain this end holds current.
    pub(crate) fn issued_current(&self) -> Option<u64> {
        self.issued.current(&self.peers_chain())
    }
}
