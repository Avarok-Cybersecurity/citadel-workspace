//! The server-operation share of a session's C2S stream.
//!
//! The C2S reader (kernel/c2s_reader.rs) offers every frame here first. A server-operation
//! frame (citadel-multipath `is_server_frame`) goes to the `ServerPath` attached for its
//! session and never to the session's windows, which do not speak that protocol; every other
//! frame goes on to the windows, as before. The path sends through `SessionLink`, which looks
//! the session's sink up per frame, so a reconnect's new link carries it.

use super::channel_link::{ChannelLink, FrameSender, HealthProbe};
use super::rate_limited::{IoSleeper, RateLimitBackoff};
use super::server_path::C2sServerPath;
use crate::kernel::server_link::SessionLink;
use citadel_multipath::messenger::Clock;
use citadel_multipath::server::is_server_frame;
use citadel_multipath::{Instant, LinkHealth};
use parking_lot::Mutex;
use std::cell::Cell;
use std::collections::HashMap;
use std::pin::Pin;
use std::sync::Arc;
use std::task::{Context, Poll};
use tokio::sync::mpsc;

/// Server frames held for a session whose path has not read them yet. Past this the newest is
/// dropped: everything the server sends a path is either an answer the path will ask again for
/// or an envelope the sender's outbox still holds until it is acked end to end.
pub(crate) const SERVER_FRAMES_HELD: usize = 256;

/// Each session's attached server path, by CID.
pub(crate) struct ServerFrameRoutes {
    held: usize,
    routes: Mutex<HashMap<u64, mpsc::Sender<Vec<u8>>>>,
}

impl ServerFrameRoutes {
    pub fn new(held: usize) -> Self {
        Self {
            held,
            routes: Mutex::default(),
        }
    }

    /// The server frames session `cid` receives from now on. A newer attach replaces an older.
    pub fn attach(&self, cid: u64) -> mpsc::Receiver<Vec<u8>> {
        let (tx, rx) = mpsc::channel(self.held);
        self.routes.lock().insert(cid, tx);
        rx
    }

    pub fn detach(&self, cid: u64) {
        self.routes.lock().remove(&cid);
    }

    /// Whether `frame`, which the server just sent `cid`, goes on to the session's windows.
    pub fn on_server_frame(&self, cid: u64, frame: &[u8]) -> bool {
        if !is_server_frame(frame) {
            return true;
        }
        let route = self.routes.lock().get(&cid).cloned();
        let why = match route.map(|tx| tx.try_send(frame.to_vec())) {
            Some(Ok(())) => return false,
            Some(Err(mpsc::error::TrySendError::Full(_))) => "its server path is behind",
            Some(Err(mpsc::error::TrySendError::Closed(_))) => "its server path is gone",
            None => "no server path is attached",
        };
        citadel_sdk::logging::warn!(target: "citadel", "[Multipath] {cid}: server frame dropped: {why}");
        false
    }
}

/// Whether a session's C2S link is up right now.
pub(crate) trait SessionLinkStatus: Send + Sync {
    fn is_up(&self, cid: u64) -> bool;
}

/// Sends a session's frames over whatever C2S link it has when each is sent.
pub(crate) struct SessionSender {
    link: Arc<dyn SessionLink>,
    cid: u64,
}

impl FrameSender for SessionSender {
    async fn send_bytes(&mut self, bytes: Vec<u8>) -> Result<(), String> {
        self.link.send_to_server(self.cid, bytes).await
    }
}

/// What the server sends the session, as the stream `ChannelLink` reads.
pub(crate) struct Frames(mpsc::Receiver<Vec<u8>>);

impl futures::Stream for Frames {
    type Item = Vec<u8>;

    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Vec<u8>>> {
        self.0.poll_recv(cx)
    }
}

/// A session's link health, remembering when it went down.
pub(crate) struct SessionHealth<K> {
    status: Arc<dyn SessionLinkStatus>,
    cid: u64,
    clock: K,
    down_since: Cell<Option<Instant>>,
}

impl<K: Clock> HealthProbe for SessionHealth<K> {
    fn health(&self) -> LinkHealth {
        if self.status.is_up(self.cid) {
            self.down_since.set(None);
            return LinkHealth::Up { rtt_ms: 0 };
        }
        let since = self.down_since.get().unwrap_or_else(|| self.clock.now());
        self.down_since.set(Some(since));
        LinkHealth::Down { since }
    }
}

pub(crate) type SessionServerPath<K> =
    C2sServerPath<ChannelLink<SessionSender, Frames, SessionHealth<K>>, IoSleeper>;

/// The workspace server refills a session's request budget every second (its per-CID token
/// bucket), so an operation it refused is asked again a quarter into that window, then at
/// doubling waits; the last of five tries comes after the budget has refilled more than once.
pub(crate) const SERVER_RATE_LIMIT_BACKOFF: RateLimitBackoff = RateLimitBackoff {
    first_ms: 250,
    max_ms: 2_000,
    attempts: 5,
};

/// Session `cid`'s server path: attached to `routes` for what the server sends it, sending
/// through `link`. Replaces any path attached for `cid` before.
pub(crate) fn session_server_path<K: Clock>(
    routes: &ServerFrameRoutes,
    link: Arc<dyn SessionLink>,
    status: Arc<dyn SessionLinkStatus>,
    cid: u64,
    clock: K,
) -> SessionServerPath<K> {
    let rx = Frames(routes.attach(cid));
    let health = SessionHealth {
        status,
        cid,
        clock,
        down_since: Cell::new(None),
    };
    let link = ChannelLink::new(SessionSender { link, cid }, rx, health);
    C2sServerPath::new(link, SERVER_RATE_LIMIT_BACKOFF, IoSleeper)
}

impl<T, R: citadel_sdk::prelude::Ratchet> crate::kernel::CitadelWorkspaceService<T, R> {
    /// Session `cid`'s server path over its C2S link, replacing any attached before.
    pub(crate) fn session_server_path<K: Clock>(&self, cid: u64, clock: K) -> SessionServerPath<K> {
        let links = Arc::new(crate::kernel::server_link::ServerLinks::new(
            self.server_connection_map.clone(),
        ));
        session_server_path(&self.server_frames, links.clone(), links, cid, clock)
    }
}
