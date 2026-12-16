//! Headroom and tailroom: a [`SecBuffer`] whose allocation has space before and after its
//! contents, so a protocol can write its headers into the same allocation and seal it there.
//!
//! The owner's rule for the message path is one allocation per message: the application writes
//! the payload into a buffer sized once for header, envelope, payload and seal, and nothing is
//! copied between it and the socket. [`SecBuffer::with_room`] makes that buffer; the protocol
//! takes it whole with [`SecBuffer::into_frame`], writes the headers backward into the headroom
//! and the trailer forward into the tailroom, seals it in place, and hands the sealed frame on with
//! [`SealFrame::sealed`].
//!
//! The allocation is a [`SecBuffer`]'s throughout: locked, and wiped if it is dropped before it is
//! sealed. Once sealed it holds only ciphertext, which goes back to the pool unwiped when the
//! writer is done with it ([`SealedFrame`]), so the next message reuses it without a system call.

use super::SecBuffer;
use bytes::BytesMut;

impl SecBuffer {
    /// `len` zeroed bytes, with `headroom` bytes of the allocation before them and room for
    /// `tailroom` more after them: one allocation, a kept one when the total fits a class
    /// (`sec_buffer_pool`). Zeroed so a short fill never exposes another owner's bytes (CWE-457).
    pub fn with_room(headroom: usize, len: usize, tailroom: usize) -> Self {
        let total = headroom.saturating_add(len).saturating_add(tailroom);
        let mut this = match super::super::sec_buffer_pool::take(total) {
            Some((inner, fresh)) => {
                let this = Self {
                    inner,
                    start: 0,
                    written: 0,
                    pooled: true,
                    locked: true,
                };
                if fresh {
                    this.lock();
                }
                this
            }
            None => Self::with_capacity(total),
        };
        this.inner.resize(headroom + len, 0);
        this.start = headroom;
        this.note_written();
        this
    }

    /// Bytes of the allocation before the contents.
    pub fn headroom(&self) -> usize {
        self.start
    }

    /// Bytes the contents can grow by without reallocating.
    pub fn tailroom(&self) -> usize {
        self.inner.capacity() - self.inner.len()
    }

    /// The whole allocation, headroom included, for sealing in place. It stays this buffer's
    /// (locked, wiped if dropped) until [`SealFrame::sealed`] lets it go.
    pub fn into_frame(mut self) -> SealFrame {
        // Everything up to the capacity may be written from here on: the wipe covers it all.
        self.written = self.inner.capacity();
        let start = std::mem::take(&mut self.start);
        SealFrame {
            capacity: self.inner.capacity(),
            buffer: self,
            start,
        }
    }
}

/// A [`SecBuffer`]'s whole allocation while a protocol writes its headers around the contents
/// and seals it in place. See the module documentation.
pub struct SealFrame {
    buffer: SecBuffer,
    /// Where the contents begin: the headroom the headers are written backward into.
    start: usize,
    /// The allocation's capacity: what the frame may grow to without moving.
    capacity: usize,
}

impl SealFrame {
    /// Where the contents begin.
    pub fn start(&self) -> usize {
        self.start
    }

    /// How long the frame may grow without moving out of its allocation.
    pub fn capacity(&self) -> usize {
        self.capacity
    }

    /// The allocation, headroom first. Writes must stay within [`Self::capacity`]: growing past
    /// it would move the bytes out of the locked allocation, which [`Self::sealed`] refuses.
    pub fn buffer_mut(&mut self) -> &mut BytesMut {
        &mut self.buffer.inner
    }

    /// The frame, once sealed. `Err` (the frame is dropped, and wiped) if a write grew it out of
    /// its allocation.
    pub fn sealed(mut self) -> Result<SealedFrame, SealFrameMoved> {
        if self.buffer.inner.capacity() != self.capacity {
            return Err(SealFrameMoved);
        }
        let buffer = &mut self.buffer;
        buffer.written = 0;
        buffer.start = 0;
        Ok(SealedFrame {
            pooled: std::mem::take(&mut buffer.pooled),
            inner: std::mem::take(&mut buffer.inner),
        })
    }
}

/// A sealed frame in the allocation its message was written in, still locked: it holds only
/// ciphertext, which is sent as it is. When the last reference to it goes (the writer has written
/// it) the allocation goes back to the pool of the thread it goes on, unwiped since it holds no
/// secret, to be the next message's buffer; or, if it is not a kept size or that thread keeps
/// enough, it is unlocked and freed.
pub struct SealedFrame {
    inner: BytesMut,
    pooled: bool,
}

impl SealedFrame {
    /// The frame as shared bytes, for the writer and anything that keeps a reference to it. The
    /// allocation is not copied; it returns as [`SealedFrame`]'s drop says.
    pub fn into_bytes(self) -> bytes::Bytes {
        bytes::Bytes::from_owner(self)
    }
}

impl AsRef<[u8]> for SealedFrame {
    fn as_ref(&self) -> &[u8] {
        &self.inner[..]
    }
}

impl Drop for SealedFrame {
    fn drop(&mut self) {
        let inner = std::mem::take(&mut self.inner);
        let inner = match self.pooled {
            true => match super::super::sec_buffer_pool::give_back(inner) {
                Ok(()) => return,
                Err(inner) => inner,
            },
            false => inner,
        };
        if inner.capacity() > 0 {
            crate::utils::mem::unlock(inner.as_ptr(), inner.capacity());
        }
    }
}

/// A sealed frame grew out of the allocation it was given (see [`SealFrame::sealed`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SealFrameMoved;

#[cfg(test)]
#[path = "sec_buffer_room_tests.rs"]
mod tests;
