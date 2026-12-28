//! What the P2P tests share: a real signed-pair link, its two ends' real P2P ratchets from a key
//! exchange bound to the link's ids (`peer::p2p_seal_binding`), and real FN-DSA-512 keys. Nothing
//! is faked: these tests are about what the cryptography lets a relay do.

use super::end::{EndTerms, LinkEnd, NewPath, P2pResumeOffer};
use super::keys::{IssuerKeys, LinkRatchets};
use super::link::P2pLink;
use crate::proto::link::reattach::v3::admission::{FirstUnknown, ResumeHolds, ResumeKey};
use crate::proto::link::reattach::v3::bucket::ResumeRate;
use crate::proto::link::reattach::v3::chain::Challenge;
use crate::proto::link::reattach::v3::given_up::GivenUp;
use crate::proto::link::reattach::v3::transcript::{generate, seal_proof, sign, SigningKey};
use crate::proto::link::reattach::v3::wire::{
    LinkName, Resume, ResumeBinding, ResumeMode, ResumeRefusal, ResumeSigScheme, Side,
};
use crate::proto::link::{Millis, ResponderId};
use crate::proto::peer::p2p_seal_binding::exchange_psks;
use crate::proto::peer::p2p_seal_binding::tests::exchange;
use crate::proto::session_resume::ResumeToken;
use citadel_crypt::ratchets::stacked::StackedRatchet;
use citadel_crypt::ratchets::Ratchet;
use citadel_types::crypto::PreSharedKey;
use std::time::Duration;

pub(super) const INITIATOR: u64 = 10;
pub(super) const RESPONDER: u64 = 20;
pub(super) const T0: Millis = Millis(1_000);
/// The production bound (Q16): 8 a minute.
pub(super) const RATE: ResumeRate = ResumeRate {
    burst: 8,
    per: Duration::from_secs(60),
};
/// The production seal deadline.
pub(super) const SEAL: Duration = Duration::from_secs(30);
pub(super) const C0: Challenge = Challenge([0xC0; 32]);
/// The token each chain here is held under.
pub(super) fn token() -> ResumeToken {
    ResumeToken::from_bytes([0x70; 32])
}

pub(super) fn link(connection: u128) -> P2pLink {
    P2pLink {
        initiator: INITIATOR,
        responder: RESPONDER,
        connection,
    }
}

/// One version of a link's P2P ratchet, as an end holds it.
#[derive(Clone)]
pub(super) struct Held(pub(super) StackedRatchet);

impl LinkRatchets<StackedRatchet> for Held {
    fn latest(&self) -> u32 {
        self.0.version()
    }
    fn oldest(&self) -> u32 {
        self.0.version()
    }
    fn at(&self, v: u32) -> Option<StackedRatchet> {
        (v == self.0.version()).then(|| self.0.clone())
    }
}

/// Both ends of `link`, keyed by a real exchange under its ids.
pub(super) struct Ends {
    pub(super) initiator: Held,
    pub(super) responder: Held,
}

impl Ends {
    pub(super) fn of(link: P2pLink) -> Self {
        let psks = exchange_psks(&PreSharedKey::from("pair"), link.context());
        let (initiator, responder) = exchange(&psks, &psks).expect("the exchange completes");
        Self {
            initiator: Held(initiator),
            responder: Held(responder),
        }
    }

    pub(super) fn of_side(&self, side: Side) -> &Held {
        match side {
            Side::Initiator => &self.initiator,
            Side::Responder => &self.responder,
        }
    }
}

/// An end's identity, from a key standing in for its account's ML-DSA-65 key.
pub(super) fn identity(side: Side) -> ResponderId {
    ResponderId::of_identity_key(&[side as u8 + 1; 1952])
}

pub(super) fn binding(link: P2pLink, resumer: Side, epoch: u64, attempt: u64) -> ResumeBinding {
    ResumeBinding {
        link: link.chain(resumer),
        epoch,
        attempt,
        mode: ResumeMode::Migrate,
        ratchet_version: 0,
        path_nonce: [attempt as u8; 32],
        transport_binding: None,
        received: 40,
        resend_floor: 30,
        sent: 12,
        rekey_abandoned: false,
        resend_from: 0,
        sig_scheme: ResumeSigScheme::FnDsa512Pornin03,
        given_up: GivenUp::default(),
    }
}

/// The end that issued `resumer`'s chain over a link, holding it at `C0` with the key registered.
pub(super) struct Issuer {
    pub(super) holds: ResumeHolds,
    pub(super) ratchets: Held,
    pub(super) id: ResponderId,
}

/// The resumer's side of a chain: its signing key and its registered verifying key.
pub(super) struct Resumer {
    pub(super) signing: SigningKey,
    pub(super) key: ResumeKey,
    pub(super) ratchets: Held,
}

/// A link whose `resumer` holds the chain its peer issued, both ends keyed for real.
pub(super) fn issued(link: P2pLink, resumer: Side) -> (Issuer, Resumer) {
    issued_on(&Ends::of(link), link, resumer)
}

/// [`issued`] over ends already keyed, so both chains of one link share its exchange.
pub(super) fn issued_on(ends: &Ends, link: P2pLink, resumer: Side) -> (Issuer, Resumer) {
    let (key, signing) = generate(ResumeSigScheme::FnDsa512Pornin03).unwrap();
    let chain = link.chain(resumer);
    let grace = Duration::from_secs(300);
    let mut holds = ResumeHolds::new(grace, RATE, SEAL).with_lookahead(SEAL + grace);
    holds.issue(chain, token(), C0, 0, T0, FirstUnknown::Theft);
    assert!(holds.register_key(&chain, &token(), key.clone()));
    let issuer = Issuer {
        holds,
        ratchets: ends.of_side(resumer.other()).clone(),
        id: identity(resumer.other()),
    };
    let resumer = Resumer {
        signing,
        key,
        ratchets: ends.of_side(resumer).clone(),
    };
    (issuer, resumer)
}

impl Resumer {
    /// A real resume over `c`, for the issuer `issuer`.
    pub(super) fn resume(&self, issuer: ResponderId, b: ResumeBinding, c: &Challenge) -> Resume {
        let proof = seal_proof(&self.ratchets.0, &issuer, &b, &token(), c).unwrap();
        let sig = sign(&self.signing, &b, &proof).unwrap();
        Resume {
            binding: b,
            proof,
            sig,
        }
    }
}

/// The link a P2P resume names.
fn link_of(frame: &Resume) -> P2pLink {
    let LinkName::P2p {
        initiator,
        responder,
        connection,
        ..
    } = frame.binding.link
    else {
        unreachable!("a P2P resume")
    };
    P2pLink {
        initiator,
        responder,
        connection,
    }
}

impl Issuer {
    /// Admits `frame` at `T0`, preparing a commit confirmed by `[attempt; 32]`.
    pub(super) fn admit(&mut self, frame: &Resume) -> Result<u64, ResumeRefusal> {
        let mut keys = IssuerKeys::read(&self.ratchets, self.id, token(), frame);
        let prepare = keys.preparer(
            &link_of(frame),
            [0x5A; 32],
            [frame.binding.attempt as u8; 32],
        );
        self.holds.admit(frame, T0, &mut keys, prepare)
    }
}

/// One end of `link(1)`, with its first link `[c0; 32]`, and the offer it sends.
pub(super) fn end(side: Side, c0: u8) -> (LinkEnd, P2pResumeOffer) {
    let terms = EndTerms {
        grace: Duration::from_secs(300),
        seal_deadline: SEAL,
        rate: RATE,
        c0: Challenge([c0; 32]),
        token: ResumeToken::generate(),
        latest: 0,
        keys: generate(ResumeSigScheme::FnDsa512Pornin03).unwrap(),
        now: T0,
    };
    LinkEnd::new(
        link(1),
        side,
        (identity(side), identity(side.other())),
        terms,
    )
}

pub(super) fn path(nonce: u8) -> NewPath {
    NewPath {
        mode: ResumeMode::Migrate,
        path_nonce: [nonce; 32],
        transport_binding: None,
        received: 3,
        resend_floor: 1,
        sent: 4,
        rekey_abandoned: false,
        resend_from: 0,
    }
}

/// Both ends, offers exchanged.
pub(super) fn paired() -> (Ends, LinkEnd, LinkEnd) {
    let ends = Ends::of(link(1));
    let (mut initiator, to_responder) = end(Side::Initiator, 0xA0);
    let (mut responder, to_initiator) = end(Side::Responder, 0xB0);
    assert!(initiator.accept(to_initiator));
    assert!(responder.accept(to_responder));
    (ends, initiator, responder)
}
