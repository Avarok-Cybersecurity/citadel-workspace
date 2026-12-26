//! A new route of a pair that resumes by proof joins its link by one resume (P2P.md §5): once
//! its QUIC connection's certificates are confirmed (`quic_binding`), the dialling end presents a
//! proof bound to those certificates, the other end admits it under the chain it issued and
//! answers sealed, and the dialler's confirmation commits it. Every step is sealed under the
//! pair's own P2P ratchet and carried on its coordination endpoint, which the server relays but
//! cannot read, forge or move to another link. A pair that does not resume by proof skips it.

use citadel_crypt::ratchets::Ratchet;
use citadel_io::time::timeout;
use citadel_types::proto::timing::P2P_STAGE_TIMEOUT;
use citadel_wire::udp_traversal::webrtc_types::Fingerprints;
use netbeam::sync::network_endpoint::NetworkEndpoint;
use serde::{Deserialize, Serialize};

use super::context::P2pLinkContext;
use crate::proto::endpoint_crypto_accessor::EndpointCryptoAccessor;
use crate::proto::link::reattach::v3::answer::ResumeAnswer;
use crate::proto::link::reattach::v3::p2p::end::NewPath;
use crate::proto::link::reattach::v3::p2p::keys::LinkRatchets;
use crate::proto::link::reattach::v3::p2p::swap::{
    answer_held, confirmed, open_path, resumed, PathCerts,
};
use crate::proto::link::reattach::v3::wire::{Resume, ResumeMode, ResumeRefusal};
use crate::proto::link::Millis;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::peer::coordination::P2P_PATH_RESUME;
use crate::proto::peer::p2p_outcome::{StageError, StageFailure};
use crate::proto::session::CitadelSession;
use crate::proto::session_resume::random_bytes;
use crate::proto::state_container::StateContainer;

/// One step of the exchange; the end with nothing to say sends `Ready`.
#[derive(Serialize, Deserialize)]
enum Step {
    Ready,
    Proof(Box<Resume>),
    Answer(ResumeAnswer),
    Confirm(Vec<u8>),
    /// The resumer holds no chain, or could not read the answer.
    Abort,
}

/// The versions of the pair's P2P ratchet this node holds, read as admission asks for them.
pub(crate) struct Held<R: Ratchet> {
    pub(crate) peer_cid: u64,
    pub(crate) state: StateContainer<R>,
}

impl<R: Ratchet> LinkRatchets<R> for Held<R> {
    fn latest(&self) -> u32 {
        EndpointCryptoAccessor::P2P(self.peer_cid, self.state.clone())
            .borrow_hr(None, |ratchet, _| ratchet.version())
            .unwrap_or_default()
    }

    fn oldest(&self) -> u32 {
        inner_state!(self.state)
            .get_virtual_connection_crypto(self.peer_cid)
            .map(|crypto| crypto.toolset().read().get_oldest_ratchet_version())
            .unwrap_or_default()
    }

    fn at(&self, v: u32) -> Option<R> {
        EndpointCryptoAccessor::P2P(self.peer_cid, self.state.clone())
            .borrow_hr(Some(v), |ratchet, _| ratchet.clone())
            .ok()
    }
}

fn refused(detail: impl std::fmt::Display) -> StageError {
    log::warn!(target: "citadel", "A new P2P route was not joined by proof: {detail}");
    StageError::new(StageFailure::CertificateMismatch, detail.to_string())
}

async fn exchange(app: &NetworkEndpoint, step: Step) -> Result<Step, StageError> {
    match timeout(
        P2P_STAGE_TIMEOUT,
        app.on(P2P_PATH_RESUME).sync_exchange_payload(step),
    )
    .await
    {
        Ok(Ok(theirs)) => Ok(theirs),
        Ok(Err(err)) => Err(StageError::new(StageFailure::Signalling, err.to_string())),
        Err(_) => Err(StageError::new(StageFailure::Timeout, "no route resume")),
    }
}

/// Joins the route whose certificates this end sees as `seen` to the link by proof, when the
/// link resumes by proof; the route must be dropped, not attached, on an error.
pub(crate) async fn join_by_proof<R: Ratchet, T: PlatformOps>(
    ctx: &P2pLinkContext<R, T>,
    seen: Option<Fingerprints>,
    now: Millis,
) -> Result<(), StageError> {
    ctx.cell.move_slot().resumption_settled().await;
    if !ctx.cell.resumes_by_proof() {
        return Ok(());
    }
    let session = CitadelSession::upgrade_weak(&ctx.session)
        .ok_or_else(|| StageError::new(StageFailure::Signalling, "the session ended"))?;
    let held = Held {
        peer_cid: ctx.peer_cid,
        state: session.state_container.clone(),
    };
    drop(session);
    let slot = ctx.cell.move_slot();
    if ctx.app.is_initiator() {
        let certs = seen.map(|seen| PathCerts {
            resumer: seen.local,
            issuer: seen.remote,
        });
        let ratchet = held
            .at(held.latest())
            .ok_or_else(|| refused("no live P2P ratchet"))?;
        let path = NewPath {
            mode: ResumeMode::Migrate,
            path_nonce: random_bytes(),
            transport_binding: None,
            received: 0,
            resend_floor: 0,
            sent: 0,
            rekey_abandoned: false,
            resend_from: 0,
        };
        let frame = slot.with_resumption(|end| open_path(end, &ratchet, certs, path));
        let Some(Ok(frame)) = frame else {
            let _ = exchange(&ctx.app, Step::Abort).await;
            return Err(refused("this end holds no chain to resume by"));
        };
        let _ = exchange(&ctx.app, Step::Proof(Box::new(frame.clone()))).await?;
        let sealed = match exchange(&ctx.app, Step::Ready).await? {
            Step::Answer(ResumeAnswer::Resumed(sealed)) => sealed,
            Step::Answer(ResumeAnswer::Refused(reason)) => {
                return Err(refused(format!("{reason:?}")))
            }
            _ => return Err(refused("the peer sent no answer")),
        };
        let read = slot.with_resumption(|end| resumed(end, &ratchet, &frame, &sealed));
        let Some(Ok((confirm, _))) = read else {
            let _ = exchange(&ctx.app, Step::Abort).await;
            return Err(refused("the answer did not open"));
        };
        let _ = exchange(&ctx.app, Step::Confirm(confirm)).await?;
        Ok(())
    } else {
        let certs = seen.map(|seen| PathCerts {
            resumer: seen.remote,
            issuer: seen.local,
        });
        let frame = match exchange(&ctx.app, Step::Ready).await? {
            Step::Proof(frame) => frame,
            _ => return Err(refused("the peer presented no proof")),
        };
        let (r, nonce) = (random_bytes(), random_bytes());
        let answered = answer_held(slot, &frame, certs, now, &held, 0, r, nonce)
            .unwrap_or(Err(ResumeRefusal::NotHeld));
        let reply = match &answered {
            Ok(a) => ResumeAnswer::Resumed(a.sealed.clone()),
            Err(reason) => ResumeAnswer::Refused(*reason),
        };
        let _ = exchange(&ctx.app, Step::Answer(reply)).await?;
        let answered = answered.map_err(|reason| refused(format!("{reason:?}")))?;
        let confirm = match exchange(&ctx.app, Step::Ready).await? {
            Step::Confirm(confirm) => confirm,
            _ => {
                slot.with_resumption(|end| end.abandon(answered.attempt));
                return Err(refused("the peer did not confirm"));
            }
        };
        let ratchet = held
            .at(frame.binding.ratchet_version)
            .ok_or_else(|| refused("the resume's ratchet version is gone"))?;
        match slot.with_resumption(|end| confirmed(end, &ratchet, &confirm)) {
            Some(Some(_)) => Ok(()),
            _ => Err(refused("the confirmation did not commit")),
        }
    }
}

/// [`join_by_proof`] for a route a stage of the link's manager opened, failing that stage.
pub(crate) async fn join_stage<R: Ratchet, T: PlatformOps>(
    ctx: &P2pLinkContext<R, T>,
    seen: Option<Fingerprints>,
    now: Millis,
    at: citadel_link::PathStage,
) -> Result<(), citadel_link::PathFailure> {
    join_by_proof(ctx, seen, now)
        .await
        .map_err(|e| citadel_link::PathFailure {
            stage: at,
            failure: super::failure::link_failure(e),
        })
}
