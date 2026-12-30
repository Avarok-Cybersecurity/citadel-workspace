//! One connected path, asked to start ICE again: the task that keeps the path answers
//! ([`RouteWatch::serve`]), because the end under it is that task's.

use std::io;

use citadel_io::time::{timeout, Duration};
use citadel_io::tokio::sync::{mpsc::UnboundedSender, oneshot};

use super::end::{SessionDescription, WebRtcEnd};
use super::route_watch::RouteWatch;
use crate::proto::peer::p2p_ice_plan::IcePlan;

/// How long one step may take: gathering alone may take four seconds where a relay is slow.
const STEP_TIMEOUT: Duration = Duration::from_secs(5);

pub(crate) enum RestartStep {
    Offer {
        ice: IcePlan,
        reply: oneshot::Sender<io::Result<SessionDescription>>,
    },
    Accept {
        ice: IcePlan,
        offer: SessionDescription,
        reply: oneshot::Sender<io::Result<SessionDescription>>,
    },
    Finish {
        answer: SessionDescription,
        reply: oneshot::Sender<io::Result<()>>,
    },
}

impl RestartStep {
    /// The first step of a restart on this end, which looks at the network anew.
    pub(super) fn starts_again(&self) -> bool {
        matches!(self, Self::Offer { .. } | Self::Accept { .. })
    }
}

/// A path of a pair that can start ICE again.
#[derive(Clone)]
pub(crate) struct RestartLink {
    /// The certificate the peer's end of it presented: which path a description is for.
    pub(super) peer_certificate: [u8; 32],
    /// Only a relay may carry it.
    pub(super) relay_only: bool,
    pub(super) steps: UnboundedSender<RestartStep>,
}

impl RestartLink {
    /// What `step` came to; `None`, said in the log, when it failed.
    pub(super) async fn ask<T>(
        &self,
        step: impl FnOnce(oneshot::Sender<io::Result<T>>) -> RestartStep,
    ) -> Option<T> {
        let (reply, answered) = oneshot::channel();
        // A path that ended has nobody to answer.
        self.steps.send(step(reply)).ok()?;
        let answered = timeout(STEP_TIMEOUT, answered).await;
        let done = answered
            .map_err(|_| io::Error::from(io::ErrorKind::TimedOut))
            .and_then(|done| done.map_err(|_| io::Error::other("the path ended"))?);
        done.inspect_err(
            |err| log::warn!(target: "citadel", "[WebRTC P2P] ICE could not start again: {err}"),
        )
        .ok()
    }
}

impl<E: WebRtcEnd> RouteWatch<E> {
    /// Does `step`. `silent` says that nothing has come back over the path for a while.
    pub(super) async fn serve(&mut self, step: RestartStep, silent: bool) {
        // Whoever asked may have stopped waiting.
        match step {
            RestartStep::Offer { ice, reply } => {
                self.end.start_again(ice, silent);
                let _ = reply.send(self.end.create_offer().await);
            }
            RestartStep::Accept { ice, offer, reply } => {
                self.end.start_again(ice, silent);
                let _ = reply.send(self.end.accept_offer(offer).await);
            }
            RestartStep::Finish { answer, reply } => {
                let _ = reply.send(self.end.apply_answer(answer).await);
            }
        }
    }
}
