//! A party inside the transport rewriting a reattach in flight, as anyone who terminates the
//! link's TLS can (Cloudflare in front of a tenant, a WebTransport edge, anyone on a raw-TCP
//! listener). [`KillableProxy`](super::link_kill::KillableProxy) applies one armed [`Edit`] to
//! the next link accepted while it is armed, which must be the link a heal dials.
//!
//! The offsets are the wire format, read from outside the SDK on purpose: a reattach and its
//! answer are a frame of the primary stream (a big-endian `u32` length, then the body), whose
//! body is a 16-byte magic and then the message, bincode fixed-int little-endian.

use citadel_io::tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use citadel_io::tokio::sync::watch;
use std::io;
use std::ops::Range;
use std::sync::{Arc, Mutex};

const LEN_PREFIX: usize = 4;
const MAGIC: &[u8; 16] = b"citadel-reattac2";
/// `Reattach.binding.received`: after the magic, `cid` (8), `attempt` (8), `ratchet_version` (4).
const REATTACH_RECEIVED: Range<usize> = 16 + 20..16 + 28;
/// `received` of the answer's `Reattached`: after the magic, the variant (4) and
/// `latest_version` (4). Every variant that carries a `Reattached` carries it first.
const ANSWER_RECEIVED: Range<usize> = 16 + 8..16 + 16;

/// What to rewrite on the next link that carries a reattach.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum Edit {
    /// Adds this to the client's count of the server's frames, in its reattach.
    ClientReceived(u64),
    /// Adds this to the server's count of the client's frames, in its answer.
    AnswerReceived(u64),
}

#[derive(Clone)]
pub struct Tamper {
    armed: Arc<Mutex<Option<Edit>>>,
    applied: watch::Sender<usize>,
}

impl Default for Tamper {
    fn default() -> Self {
        Self {
            armed: Arc::default(),
            applied: watch::channel(0).0,
        }
    }
}

impl Tamper {
    /// Rewrites the next reattach, or the answer to it, once.
    pub fn arm(&self, edit: Edit) {
        *self.armed.lock().unwrap() = Some(edit);
    }

    pub fn is_armed(&self) -> bool {
        self.armed.lock().unwrap().is_some()
    }

    /// How many edits were applied so far.
    pub fn applied(&self) -> usize {
        *self.applied.borrow()
    }

    /// Relays a link's first client frame, and the server's frames up to its answer to a
    /// reattach, applying the armed edit to the one it names; returns once both are through. The
    /// server may speak first (its first-packet signal), so the two directions run together.
    /// Every byte after them is left to the caller's relay.
    pub async fn first_frames<C, S, CW, SW>(
        &self,
        client_rx: &mut C,
        server_tx: &mut SW,
        server_rx: &mut S,
        client_tx: &mut CW,
    ) -> io::Result<()>
    where
        C: AsyncRead + Unpin,
        S: AsyncRead + Unpin,
        CW: AsyncWrite + Unpin,
        SW: AsyncWrite + Unpin,
    {
        let edit = self.take();
        let up = async {
            let mut first = read_frame(client_rx).await?;
            let is_reattach = first[LEN_PREFIX..].starts_with(MAGIC);
            if let (true, Some(Edit::ClientReceived(add))) = (is_reattach, edit) {
                bump(&mut first, REATTACH_RECEIVED, add);
                self.applied.send_modify(|n| *n += 1);
            }
            server_tx.write_all(&first).await
        };
        let down = async {
            loop {
                let mut frame = read_frame(server_rx).await?;
                let is_answer = frame[LEN_PREFIX..].starts_with(MAGIC);
                if let (true, Some(Edit::AnswerReceived(add))) = (is_answer, edit) {
                    bump(&mut frame, ANSWER_RECEIVED, add);
                    self.applied.send_modify(|n| *n += 1);
                }
                client_tx.write_all(&frame).await?;
                if is_answer {
                    return Ok(());
                }
            }
        };
        citadel_io::tokio::try_join!(up, down).map(|_| ())
    }

    fn take(&self) -> Option<Edit> {
        self.armed.lock().unwrap().take()
    }
}

/// Adds `add` to the little-endian `u64` at `field` of `frame`'s body.
fn bump(frame: &mut [u8], field: Range<usize>, add: u64) {
    let at = LEN_PREFIX + field.start..LEN_PREFIX + field.end;
    let value = u64::from_le_bytes(frame[at.clone()].try_into().unwrap());
    frame[at].copy_from_slice(&(value + add).to_le_bytes());
}

/// One whole frame, its length prefix included.
async fn read_frame<R: AsyncRead + Unpin>(from: &mut R) -> io::Result<Vec<u8>> {
    let mut prefix = [0u8; LEN_PREFIX];
    from.read_exact(&mut prefix).await?;
    let mut frame = prefix.to_vec();
    frame.resize(LEN_PREFIX + u32::from_be_bytes(prefix) as usize, 0);
    from.read_exact(&mut frame[LEN_PREFIX..]).await?;
    Ok(frame)
}
