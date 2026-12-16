//! [`SecBuffer`]'s conversions: an owned allocation is adopted whole, borrowed bytes are copied.
use super::SecBuffer;
use bytes::{Bytes, BytesMut};

impl From<Vec<u8>> for SecBuffer {
    fn from(inner: Vec<u8>) -> Self {
        Self::from(BytesMut::from(Bytes::from(inner)))
    }
}

impl From<BytesMut> for SecBuffer {
    /// Adopts `inner` whole: its spare capacity may hold what its last owner truncated away.
    fn from(inner: BytesMut) -> Self {
        let written = inner.capacity();
        Self::locked(inner, written)
    }
}

impl From<Bytes> for SecBuffer {
    fn from(inner: Bytes) -> Self {
        // Zero-copy when the `Bytes` uniquely owns its allocation (e.g. came from a
        // `Vec`/`BytesMut`); otherwise reclaims by copying. Mirrors the `Vec<u8>` path.
        Self::from(BytesMut::from(inner))
    }
}

impl<const N: usize> From<[u8; N]> for SecBuffer {
    fn from(this: [u8; N]) -> Self {
        Self::from(&this as &[u8])
    }
}

impl From<&[u8]> for SecBuffer {
    fn from(this: &[u8]) -> Self {
        Self::copied(this)
    }
}

impl From<&str> for SecBuffer {
    fn from(this: &str) -> Self {
        Self::copied(this.as_bytes())
    }
}

impl SecBuffer {
    /// Adopts `inner`, a view of a frame as it was read and decrypted, without copying it and
    /// without locking it: the frame's buffer was never locked, and locking every received view
    /// costs a global lock and, often, a system call per message. It is wiped when it drops, like
    /// any other, spare capacity included; growing it moves it into a locked allocation.
    pub fn from_received(inner: BytesMut) -> Self {
        Self {
            written: inner.capacity(),
            inner,
            start: 0,
            pooled: false,
            locked: false,
        }
    }
}
