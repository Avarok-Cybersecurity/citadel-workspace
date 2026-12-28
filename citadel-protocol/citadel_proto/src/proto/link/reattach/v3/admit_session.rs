//! A v3 resume admitted against the session it names (DESIGN.md §4): the held session's keys are
//! read before the manager's lock is taken, as v2's are, and the pure rule
//! ([`ResumeHolds::admit`](super::admission::ResumeHolds)) decides under it.

use super::admission::{LinkKeys, Pending, ResumeKey};
use super::answer::{confirm_digest, seal_resumed, Resumed};
use super::chain::{exported, Challenge};
use super::transcript::{proof_opens, verifies};
use super::wire::{LinkName, ResumeMode};
use super::wire::{Resume, ResumeRefusal};
use crate::proto::endpoint_crypto_accessor::EndpointCryptoAccessor;
use crate::proto::link::journal::resume::{
    ends_the_session, server_admits, server_admits_migrate, ClientJournal,
};
use crate::proto::link::ResponderId;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::packet_crafter::peer_cmd::C2S_IDENTITY_CID;
use crate::proto::session::CitadelSession;
use crate::proto::session_manager::CitadelSessionManager;
use crate::proto::session_resume::{random_bytes, ResumeToken};
use citadel_crypt::ratchets::Ratchet;

/// The held session's keys, as admission asks for them: the ratchet of the version the resume
/// names, when it is still held, and the server's latest.
struct Held<'a, R> {
    frame: &'a Resume,
    server: ResponderId,
    token: ResumeToken,
    at_v: Option<R>,
    latest: u32,
    oldest: u32,
}

impl<R: Ratchet> LinkKeys for Held<'_, R> {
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
                &self.server,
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

/// An admitted resume, waiting for its confirmation.
pub(crate) struct Tentative<R: Ratchet, T: PlatformOps> {
    pub(crate) session: CitadelSession<R, T>,
    pub(crate) key: LinkName,
    /// Seals the answer, and opens the confirmation.
    pub(crate) ratchet: R,
    pub(crate) answer: Vec<u8>,
    /// The server's final count of the client's frames on the stream the resume fenced.
    pub(crate) received: u64,
}

/// Why a resume was not admitted, and the session a theft ended.
pub(crate) struct Refused<R: Ratchet, T: PlatformOps> {
    pub(crate) reason: ResumeRefusal,
    pub(crate) stolen: Option<CitadelSession<R, T>>,
}

fn refused<R: Ratchet, T: PlatformOps>(reason: ResumeRefusal) -> Refused<R, T> {
    Refused {
        reason,
        stolen: None,
    }
}

impl<R: Ratchet, T: PlatformOps> CitadelSessionManager<R, T> {
    pub(crate) fn admit_resume(&self, frame: &Resume) -> Result<Tentative<R, T>, Refused<R, T>> {
        let b = frame.binding;
        let links = self
            .link_mode()
            .managed()
            .cloned()
            .ok_or_else(|| refused(ResumeRefusal::NotHeld))?;
        let key = b.link;
        let c2s = key.c2s().ok_or_else(|| refused(ResumeRefusal::NotHeld))?;
        let session = inner!(self)
            .sessions
            .get(&c2s)
            .map(|(_, session)| session.clone());
        let session = session.ok_or_else(|| refused(ResumeRefusal::NotHeld))?;
        let (Some(token), Some(server)) = (session.resume.get().issued(), session.server_id.get())
        else {
            return Err(refused(ResumeRefusal::NotHeld));
        };
        let (at_v, versions) = keys_of(&session, b.ratchet_version);
        let (latest, oldest) = versions.ok_or_else(|| refused(ResumeRefusal::NotHeld))?;
        let s_v = at_v.as_ref().map(exported).transpose();
        let s_v = s_v.map_err(|_| refused(ResumeRefusal::OutsideWindow))?;
        let (r, confirm_nonce) = (random_bytes(), random_bytes());
        let mut held = Held {
            frame,
            server,
            token,
            at_v,
            latest,
            oldest,
        };
        let prepare = |c: &Challenge, n: u64| {
            s_v.map(|s_v| Pending {
                confirm: confirm_digest(&confirm_nonce),
                next: c.next(n + 1, b.ratchet_version, &r, &s_v),
                latest,
            })
        };
        let now = links.clock().now();
        let admitted = inner_mut!(self)
            .resume_holds
            .as_mut()
            .map(|holds| holds.admit(frame, now, &mut held, prepare))
            .unwrap_or(Err(ResumeRefusal::NotHeld));
        match admitted {
            Ok(_) => {}
            Err(ResumeRefusal::TheftSuspected) => {
                return Err(Refused {
                    reason: ResumeRefusal::TheftSuspected,
                    stolen: Some(session),
                })
            }
            Err(reason) => return Err(refused(reason)),
        }
        let Some(ratchet) = held.at_v else {
            self.abandon_resume(&key, b.attempt);
            return Err(refused(ResumeRefusal::OutsideWindow));
        };
        let client = ClientJournal {
            received: b.received,
            resend_floor: b.resend_floor,
            sent: b.sent,
            rekey_abandoned: b.rekey_abandoned,
        };
        let admits = match b.mode {
            ResumeMode::Migrate => server_admits_migrate,
            ResumeMode::Redial => server_admits,
        };
        let received = admits(&session, &client).inspect_err(|reason| {
            self.abandon_resume(&key, b.attempt);
            if ends_the_session(*reason) {
                log::warn!(target: "citadel", "{key} cannot resume whole ({reason:?}); it ends, and its client signs in afresh");
                session.shutdown();
            }
        });
        let received = received.map_err(refused)?;
        let resumed = Resumed {
            attempt: b.attempt,
            path_nonce: b.path_nonce,
            latest_version: latest,
            received,
            confirm_nonce,
            next_r: r,
        };
        let answer = seal_resumed(&ratchet, &resumed).map_err(|err| {
            log::warn!(target: "citadel", "{key}'s resume could not be answered: {err}");
            self.abandon_resume(&key, b.attempt);
            refused(ResumeRefusal::ProofInvalid)
        })?;
        Ok(Tentative {
            session,
            key,
            ratchet,
            answer,
            received,
        })
    }

    /// `attempt`'s path is dropped; a rekey its Migrate held moves the chain now.
    pub(crate) fn abandon_resume(&self, key: &LinkName, attempt: u64) {
        let held = inner_mut!(self).resume_holds.as_mut().is_some_and(|holds| {
            holds.abandon(key, attempt);
            holds.take_held_rotation(key)
        });
        self.rotate_held(key, held);
    }

    /// The tentative path confirmed: the resume commits, or `None` when nothing matches.
    pub(crate) fn commit_resume(
        &self,
        key: &LinkName,
        attempt: u64,
        confirm: &[u8; 32],
    ) -> Option<u64> {
        let (n, held) = {
            let mut inner = inner_mut!(self);
            let holds = inner.resume_holds.as_mut()?;
            (
                holds.commit(key, attempt, confirm),
                holds.take_held_rotation(key),
            )
        };
        self.rotate_held(key, held);
        n
    }

    /// A Migrate's freeze ended with a rekey `held`: the session's chain moves now.
    fn rotate_held(&self, key: &LinkName, held: bool) {
        let session = key.c2s().filter(|_| held).and_then(|c2s| {
            let sessions = &inner!(self).sessions;
            sessions.get(&c2s).map(|(_, session)| session.clone())
        });
        if let Some(session) = session {
            super::rotation::server_rotates_now(&session);
        }
    }
}

/// The session's ratchet of version `v`, when held, and its latest and oldest held versions.
/// Read before the manager's lock is taken: the session's state is never locked under it.
fn keys_of<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    v: u32,
) -> (Option<R>, Option<(u32, u32)>) {
    let accessor = EndpointCryptoAccessor::C2S(session.state_container.clone());
    let at_v = accessor
        .borrow_hr(Some(v), |ratchet, _| ratchet.clone())
        .ok();
    let versions = accessor
        .borrow_hr(None, |ratchet, state| {
            let crypto = state.get_virtual_connection_crypto(C2S_IDENTITY_CID)?;
            let oldest = crypto.toolset().read().get_oldest_ratchet_version();
            Some((ratchet.version(), oldest))
        })
        .ok()
        .flatten();
    (at_v, versions)
}
