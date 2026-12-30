//! A quick look at whether the server still answers, taken when something gives a reason to doubt
//! the path to it: the device says its network may have changed, or a route to a peer went silent.
//! A reason to look proves nothing, so the path is left only when the look goes unanswered; then
//! at once, where the supervisor's own probes would take ten seconds more. The session heals as
//! after any dropped stream (`reattach::heal`) and loses nothing.

use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};

use citadel_crypt::ratchets::Ratchet;
use citadel_io::time::{Duration, Instant};
use citadel_io::tokio::sync::watch;
use citadel_io::Mutex;
use citadel_types::proto::SmoothedRtt;

use super::swap::heals_itself;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::peer::route_hearing::doubted_answer_within;
use crate::proto::server_probe::ServerProbeOutcome;
use crate::proto::session::CitadelSession;

/// A look may leave the path this often. The server takes eight resumes a minute from a session
/// (`PRODUCTION_LINK_POLICY`); half are left for paths that drop by themselves.
const LEAVES: usize = 4;
const PER: Duration = Duration::from_secs(60);

/// Looks are at least this far apart: whoever doubts the path goes on doubting it.
pub(crate) const APART: Duration = Duration::from_millis(500);

/// What a client session knows of its way to the server.
#[derive(Default)]
pub(crate) struct ServerReach {
    /// A stream carries the session: it is not between two.
    up: AtomicBool,
    /// How many streams have carried it.
    streams: AtomicU64,
    /// Told each time the session has a stream again after it had none.
    returned: watch::Sender<()>,
    looking: AtomicBool,
    looked: Mutex<Option<Instant>>,
    rtt: Mutex<SmoothedRtt>,
    left: Mutex<VecDeque<Instant>>,
}

impl ServerReach {
    pub(super) fn carried(&self) {
        let _ = self.streams.fetch_add(1, Ordering::AcqRel);
        if !self.up.swap(true, Ordering::AcqRel) {
            self.returned.send_replace(());
        }
    }

    pub(super) fn dropped(&self) {
        self.up.store(false, Ordering::Release);
    }

    /// Resolves once the session was without a stream and has one again. One moved from stream to
    /// stream was never without.
    pub(crate) async fn reopened(&self) {
        if self.returned.subscribe().changed().await.is_err() {
            std::future::pending().await
        }
    }

    pub(crate) fn is_up(&self) -> bool {
        self.up.load(Ordering::Acquire)
    }

    #[cfg(all(
        test,
        feature = "localhost-testing",
        feature = "multi-threaded",
        not(target_family = "wasm")
    ))]
    pub(crate) fn is_looking(&self) -> bool {
        self.looking.load(Ordering::Acquire)
    }

    pub(crate) fn answered_in(&self, rtt: Duration) {
        let _ = self.rtt.lock().observe(rtt);
    }

    /// Whether a look may be taken at `now`, which is then taken.
    fn may_look(&self, now: Instant) -> bool {
        let mut looked = self.looked.lock();
        let may = looked.is_none_or(|at| now.duration_since(at) >= APART)
            && !self.looking.swap(true, Ordering::AcqRel);
        if may {
            *looked = Some(now);
        }
        may
    }

    /// Whether a look that went unanswered at `now` may leave the path.
    fn may_leave(&self, now: Instant) -> bool {
        let mut left = self.left.lock();
        while left
            .front()
            .is_some_and(|at| now.duration_since(*at) >= PER)
        {
            let _ = left.pop_front();
        }
        let may = left.len() < LEAVES;
        if may {
            left.push_back(now);
        }
        may
    }
}

/// Takes a look, unless one was just taken or `session` could not leave the path anyway.
pub(crate) fn look_at_server<R: Ratchet, T: PlatformOps>(session: &CitadelSession<R, T>) {
    let reach = &session.link.reach;
    if session.is_server || !reach.is_up() || !heals_itself(session) {
        return;
    }
    if !reach.may_look(Instant::now()) {
        return;
    }
    let session = session.clone();
    spawn!(async move {
        look(&session).await;
        session.link.reach.looking.store(false, Ordering::Release);
    });
}

async fn look<R: Ratchet, T: PlatformOps>(session: &CitadelSession<R, T>) {
    let reach = &session.link.reach;
    let stream = reach.streams.load(Ordering::Acquire);
    let within = doubted_answer_within(reach.rtt.lock().get());
    // A probe that cannot be sent says nothing of the path.
    let Ok(probe) = session.send_probe() else {
        return;
    };
    match probe.outcome(within).await {
        ServerProbeOutcome::Ok(rtt) => reach.answered_in(rtt),
        ServerProbeOutcome::Error(_) => {}
        ServerProbeOutcome::Timeout => {
            let same = reach.streams.load(Ordering::Acquire) == stream;
            if same && reach.is_up() && reach.may_leave(Instant::now()) {
                log::info!(target: "citadel", "C2S session {:?}: the server did not answer within {within:?}; reopening its path", session.session_cid.get());
                session.link.repath();
            }
        }
    }
}

#[cfg(test)]
#[path = "server_look_tests.rs"]
mod tests;
