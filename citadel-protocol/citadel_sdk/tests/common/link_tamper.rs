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
/// Reattach v2's frames, which a session heals with until its server issued it a challenge.
const MAGIC: &[u8; 16] = b"citadel-reattac2";
/// `Reattach.binding.received`: after the magic, `cid` (8), `attempt` (8), `ratchet_version` (4).
const REATTACH_RECEIVED: Range<usize> = 16 + 20..16 + 28;
/// `received` of the answer's `Reattached`: after the magic, the variant (4) and
/// `latest_version` (4). Every variant that carries a `Reattached` carries it first.
const ANSWER_RECEIVED: Range<usize> = 16 + 8..16 + 16;
/// Reattach v3's frames (`proto::link::reattach::v3::frame`).
const MAGIC_V3: &[u8; 16] = b"citadel-reattac3";
/// `Resume.binding.received`: after the magic, the link (variant 4, `cid` 8, `device` 16),
/// `epoch` (8), `attempt` (8), `mode` (4), `ratchet_version` (4), `path_nonce` (32) and an empty
/// `transport_binding` (1).
const RESUME_RECEIVED: Range<usize> = 16 + 85..16 + 93;
/// Eight bytes of a `Resumed` answer's ciphertext: after the magic, the variant (4) and the sealed
/// bytes' length (8). The answer is encrypted, so whatever these were, they now are not.
const RESUMED_SEALED: Range<usize> = 16 + 12..16 + 20;

/// What to rewrite on the next link that carries a reattach.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum Edit {
    /// Adds this to the client's count of the server's frames, in its reattach.
    ClientReceived(u64),
    /// Adds this to the server's count of the client's frames, in its answer.
    AnswerReceived(u64),
    /// Keeps the client's resume from the server, as a party that diverts the path does, and ends
    /// the link; the frame is kept for [`Tamper::captured`].
    Divert,
    /// Loses the server's answer on its way to the client.
    DropAnswer,
    /// Holds the server's answer until the client has sent this many frames behind its resume,
    /// relaying them to the server: only a client that sends ahead of its answer gets it.
    HoldAnswerUntil(usize),
}

#[derive(Clone)]
pub struct Tamper {
    armed: Arc<Mutex<Option<Edit>>>,
    applied: watch::Sender<usize>,
    captured: Arc<Mutex<Option<Vec<u8>>>>,
}

impl Default for Tamper {
    fn default() -> Self {
        Self {
            armed: Arc::default(),
            applied: watch::channel(0).0,
            captured: Arc::default(),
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

    /// The frame a [`Edit::Divert`] kept, length prefix included.
    pub fn captured(&self) -> Option<Vec<u8>> {
        self.captured.lock().unwrap().clone()
    }

    /// The count of edits applied, to wait on.
    pub fn watch_applied(&self) -> watch::Receiver<usize> {
        self.applied.subscribe()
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
        let ahead = watch::channel(0usize).0;
        let up = async {
            let mut first = read_frame(client_rx).await?;
            let field = form_of(&first).map(|v3| {
                if v3 {
                    RESUME_RECEIVED
                } else {
                    REATTACH_RECEIVED
                }
            });
            if let (Some(field), Some(Edit::ClientReceived(add))) = (field.clone(), edit) {
                bump(&mut first, field, add);
                self.applied.send_modify(|n| *n += 1);
            }
            if let (Some(_), Some(Edit::Divert)) = (field.clone(), edit) {
                *self.captured.lock().unwrap() = Some(first);
                self.applied.send_modify(|n| *n += 1);
                return Err(io::Error::other("the resume was diverted"));
            }
            server_tx.write_all(&first).await?;
            if let (Some(_), Some(Edit::HoldAnswerUntil(n))) = (field, edit) {
                for _ in 0..n {
                    let frame = read_frame(client_rx).await?;
                    server_tx.write_all(&frame).await?;
                    ahead.send_modify(|sent| *sent += 1);
                }
            }
            Ok(())
        };
        let down = async {
            loop {
                let mut frame = read_frame(server_rx).await?;
                let field =
                    form_of(&frame).map(|v3| if v3 { RESUMED_SEALED } else { ANSWER_RECEIVED });
                if let (Some(field), Some(Edit::AnswerReceived(add))) = (field.clone(), edit) {
                    bump(&mut frame, field, add);
                    self.applied.send_modify(|n| *n += 1);
                }
                if let (Some(_), Some(Edit::DropAnswer)) = (field.clone(), edit) {
                    self.applied.send_modify(|n| *n += 1);
                    return Ok(());
                }
                if let (Some(_), Some(Edit::HoldAnswerUntil(n))) = (field.clone(), edit) {
                    let mut sent = ahead.subscribe();
                    if sent.wait_for(|sent| *sent >= n).await.is_err() {
                        return Err(io::Error::other("the client's link ended"));
                    }
                    self.applied.send_modify(|n| *n += 1);
                }
                client_tx.write_all(&frame).await?;
                if field.is_some() {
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

/// Whether `frame` is a reattach frame: `Some(true)` for v3, `Some(false)` for v2.
fn form_of(frame: &[u8]) -> Option<bool> {
    let body = &frame[LEN_PREFIX..];
    match (body.starts_with(MAGIC_V3), body.starts_with(MAGIC)) {
        (true, _) => Some(true),
        (_, true) => Some(false),
        _ => None,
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
