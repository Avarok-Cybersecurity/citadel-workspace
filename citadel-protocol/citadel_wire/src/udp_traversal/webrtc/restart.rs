//! ICE started again on a connection that is already up: its device moved to another network, so
//! the addresses the two ends met at are gone. New descriptions are exchanged and a new pair is
//! found; DTLS, SCTP and the channels never notice.

use std::io;
use std::time::Instant;

use citadel_io::tokio::sync::oneshot;
use str0m::change::SdpPendingOffer;
use str0m::Candidate;

use super::super::webrtc_types::certificate;
use super::driver::Driver;
use super::gather::{gather_after_a_move, RtcReach};
use super::paths::Paths;
use super::peer::{remote_candidates, RtcLink};

/// The sockets and the relay of the network the device is on now.
pub(super) struct Fresh {
    paths: Paths,
    candidates: Vec<Candidate>,
}

/// What the driver is asked for. `fresh` is `None` when this end's addresses still hold.
pub(super) enum Restart {
    Offer {
        fresh: Option<Fresh>,
        reply: oneshot::Sender<io::Result<String>>,
    },
    Accept {
        sdp: String,
        remote: Vec<Candidate>,
        fresh: Option<Fresh>,
        reply: oneshot::Sender<io::Result<String>>,
    },
    Finish {
        sdp: String,
        remote: Vec<Candidate>,
        reply: oneshot::Sender<io::Result<()>>,
    },
}

/// The offer the peer has not answered yet.
pub(super) type Pending = Option<SdpPendingOffer>;

async fn freshly(moved_to: Option<RtcReach>) -> io::Result<Option<Fresh>> {
    let Some(reach) = moved_to else {
        return Ok(None);
    };
    let (paths, candidates) = gather_after_a_move(reach).await?;
    Ok(Some(Fresh { paths, candidates }))
}

impl RtcLink {
    async fn ask<T>(
        &self,
        restart: impl FnOnce(oneshot::Sender<io::Result<T>>) -> Restart,
    ) -> io::Result<T> {
        let ended = || io::Error::other("the connection ended");
        let (reply, answered) = oneshot::channel();
        self.restarts.send(restart(reply)).map_err(|_| ended())?;
        answered.await.map_err(|_| ended())?
    }

    /// `sdp`'s addresses, if it names the certificate this connection's peer has.
    fn addresses_of_the_same_peer(
        &self,
        sdp: &str,
        beside: &[String],
    ) -> io::Result<Vec<Candidate>> {
        if certificate(sdp)? != self.fingerprints().remote {
            return Err(io::Error::new(
                io::ErrorKind::PermissionDenied,
                "the description names another certificate than the connection's peer",
            ));
        }
        Ok(remote_candidates(sdp, beside))
    }

    /// Either end: a new offer. `moved_to` is how this end is reached now, when its network
    /// changed. Asked again before the answer, the new offer replaces the old.
    pub async fn restart_offer(&self, moved_to: Option<RtcReach>) -> io::Result<String> {
        let fresh = freshly(moved_to).await?;
        self.ask(|reply| Restart::Offer { fresh, reply }).await
    }

    /// The other end: the answer to its peer's new offer.
    pub async fn accept_restart(
        &self,
        sdp: &str,
        candidates: &[String],
        moved_to: Option<RtcReach>,
    ) -> io::Result<String> {
        let remote = self.addresses_of_the_same_peer(sdp, candidates)?;
        let (sdp, fresh) = (sdp.into(), freshly(moved_to).await?);
        self.ask(|reply| Restart::Accept {
            sdp,
            remote,
            fresh,
            reply,
        })
        .await
    }

    /// The end that offered: looks for the peer where its answer says it is.
    pub async fn finish_restart(&self, sdp: &str, candidates: &[String]) -> io::Result<()> {
        let remote = self.addresses_of_the_same_peer(sdp, candidates)?;
        let sdp = sdp.into();
        self.ask(|reply| Restart::Finish { sdp, remote, reply })
            .await
    }
}

impl Driver {
    pub(super) fn restart(&mut self, restart: Restart) {
        self.connection.at(Instant::now());
        // A caller that went away wants no answer.
        match restart {
            Restart::Offer { fresh, reply } => {
                self.move_to(fresh);
                let _ = reply.send(self.connection.restart_offer().map(|(sdp, pending)| {
                    self.pending = Some(pending);
                    sdp
                }));
            }
            Restart::Accept {
                sdp,
                remote,
                fresh,
                reply,
            } => {
                self.move_to(fresh);
                let answered = self.connection.answer(&sdp);
                self.pending = None;
                self.look_at(&remote);
                let _ = reply.send(answered);
            }
            Restart::Finish { sdp, remote, reply } => {
                let finished = match self.pending.take() {
                    Some(pending) => self.connection.accept_answer(pending, &sdp),
                    None => Err(io::Error::other("an answer to no offer")),
                };
                if finished.is_ok() {
                    self.look_at(&remote);
                }
                let _ = reply.send(finished);
            }
        }
    }

    fn move_to(&mut self, fresh: Option<Fresh>) {
        let Some(Fresh { paths, candidates }) = fresh else {
            return;
        };
        self.paths = paths;
        self.relayed_to = None;
        self.connection.moved(candidates);
    }

    fn look_at(&mut self, remote: &[Candidate]) {
        self.paths.permit(remote.iter().map(|c| c.addr().ip()));
        self.connection.add_remote(remote);
    }
}
