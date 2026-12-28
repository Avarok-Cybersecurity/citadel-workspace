//! The client-to-server half of a [`super::link_kill::KillableProxy`] link that can die at a
//! chosen frame of the primary stream, as a link dying mid-write does: that frame and every one
//! after it left the client and never reached the server. A link loses a suffix of what was
//! written, never a frame in the middle, so nothing after the lost frame gets through either. The stream's frames are a big-endian `u32` length, then
//! the body; with the header obfuscator off (as the localhost tests run), a body begins with its
//! header's `cmd_primary` and `cmd_aux`.

use citadel_io::tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use citadel_io::tokio::sync::watch;
use std::sync::{Arc, Mutex};

const LEN_PREFIX: usize = 4;

/// The frame a link dies at, by its header's first two bytes, and how many frames with that
/// header the dead link lost.
#[derive(Clone)]
pub struct Withhold {
    target: Arc<Mutex<Option<[u8; 2]>>>,
    withheld: watch::Sender<usize>,
    /// A header counted as it passes, without loss ([`Withhold::observe`]).
    observed: Arc<Mutex<Option<[u8; 2]>>>,
    seen: watch::Sender<usize>,
    /// A header the link stops at until released ([`Withhold::hold_from`]).
    held: Arc<Mutex<Option<[u8; 2]>>>,
    holding: watch::Sender<bool>,
    released: watch::Sender<bool>,
}

impl Default for Withhold {
    fn default() -> Self {
        Self {
            target: Arc::default(),
            withheld: watch::channel(0).0,
            observed: Arc::default(),
            seen: watch::channel(0).0,
            held: Arc::default(),
            holding: watch::channel(false).0,
            released: watch::channel(false).0,
        }
    }
}

impl Withhold {
    /// The link dies at the next client frame whose header starts `cmd_primary`, `cmd_aux`.
    pub fn arm(&self, cmd_primary: u8, cmd_aux: u8) {
        *self.target.lock().unwrap() = Some([cmd_primary, cmd_aux]);
    }

    /// Waits until a link died at its target.
    pub async fn withheld(&self) {
        self.withheld_at_least(1).await;
    }

    /// Waits until `n` frames with the target's header were lost.
    pub async fn withheld_at_least(&self, n: usize) {
        let mut withheld = self.withheld.subscribe();
        withheld.wait_for(|lost| *lost >= n).await.unwrap();
    }

    /// Counts every frame whose header starts `cmd_primary`, `cmd_aux` that passes, on a link
    /// accepted from now on.
    pub fn observe(&self, cmd_primary: u8, cmd_aux: u8) {
        *self.observed.lock().unwrap() = Some([cmd_primary, cmd_aux]);
    }

    /// How many observed frames passed so far.
    pub fn seen(&self) -> usize {
        *self.seen.borrow()
    }

    /// Waits until `n` observed frames passed.
    pub async fn seen_at_least(&self, n: usize) {
        let mut seen = self.seen.subscribe();
        seen.wait_for(|passed| *passed >= n).await.unwrap();
    }

    /// The link stops at the next frame whose header starts `cmd_primary`, `cmd_aux`: that
    /// frame and every one after it wait, in order, until [`Withhold::release`]. A link that was
    /// released can be stopped again.
    pub fn hold_from(&self, cmd_primary: u8, cmd_aux: u8) {
        self.holding.send_modify(|stopped| *stopped = false);
        self.released.send_modify(|released| *released = false);
        *self.held.lock().unwrap() = Some([cmd_primary, cmd_aux]);
    }

    /// Waits until the link stopped at its held frame.
    pub async fn holding(&self) {
        let mut holding = self.holding.subscribe();
        let _ = holding.wait_for(|stopped| *stopped).await.unwrap();
    }

    /// Lets the held frames through.
    pub fn release(&self) {
        self.released.send_modify(|released| *released = true);
    }

    /// Stops at `body` if it is the held frame, until released.
    async fn hold(&self, body: &[u8]) {
        let stops = {
            let mut held = self.held.lock().unwrap();
            held.is_some_and(|header| body.starts_with(&header))
                .then(|| held.take())
                .is_some()
        };
        if stops {
            self.holding.send_modify(|stopped| *stopped = true);
            let mut released = self.released.subscribe();
            let _ = released.wait_for(|released| *released).await.unwrap();
        }
    }

    /// Whether a link is armed to die and has not yet, counts a header, or is to stop at one.
    pub fn is_armed(&self) -> bool {
        self.target.lock().unwrap().is_some()
            || self.observed.lock().unwrap().is_some()
            || self.held.lock().unwrap().is_some()
    }

    fn passed(&self, body: &[u8]) {
        if self
            .observed
            .lock()
            .unwrap()
            .is_some_and(|header| body.starts_with(&header))
        {
            self.seen.send_modify(|n| *n += 1);
        }
    }

    /// The header `body` kills the link at, if it is the armed frame; it is disarmed.
    fn kills(&self, body: &[u8]) -> Option<[u8; 2]> {
        let mut target = self.target.lock().unwrap();
        target
            .is_some_and(|header| body.starts_with(&header))
            .then(|| target.take())
            .flatten()
    }

    fn lost(&self) {
        self.withheld.send_modify(|n| *n += 1);
    }
}

/// Copies `from` to `to` frame by frame while armed; once the armed frame passes, this link
/// forwards nothing more, and counts the frames with its header that it loses. A link never armed
/// is copied byte for byte. Ends when either side does.
pub async fn pump<Rd, Wr>(mut from: Rd, mut to: Wr, withhold: Withhold)
where
    Rd: AsyncRead + Unpin,
    Wr: AsyncWrite + Unpin,
{
    let mut pending = Vec::new();
    let mut chunk = vec![0u8; 64 * 1024];
    let mut dead: Option<[u8; 2]> = None;
    while dead.is_some() || withhold.is_armed() {
        let Ok(read) = from.read(&mut chunk).await else {
            return;
        };
        if read == 0 {
            return;
        }
        pending.extend_from_slice(&chunk[..read]);
        while let Some(frame) = next_frame(&mut pending) {
            let body = &frame[LEN_PREFIX..];
            if dead.is_none() {
                dead = withhold.kills(body);
            }
            match dead {
                Some(header) if body.starts_with(&header) => withhold.lost(),
                Some(_) => {}
                None => {
                    withhold.hold(body).await;
                    withhold.passed(body);
                    if to.write_all(&frame).await.is_err() {
                        return;
                    }
                }
            }
        }
    }
    if to.write_all(&pending).await.is_err() {
        return;
    }
    let _ = citadel_io::tokio::io::copy(&mut from, &mut to).await;
}

/// The next whole frame, prefix included, taken off the front of `pending`.
fn next_frame(pending: &mut Vec<u8>) -> Option<Vec<u8>> {
    let prefix: [u8; LEN_PREFIX] = pending.get(..LEN_PREFIX)?.try_into().ok()?;
    let total = LEN_PREFIX + u32::from_be_bytes(prefix) as usize;
    (pending.len() >= total).then(|| pending.drain(..total).collect())
}
