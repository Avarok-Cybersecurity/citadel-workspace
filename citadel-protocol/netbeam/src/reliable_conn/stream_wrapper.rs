//! [`ReliableOrderedStreamToTarget`] over any byte stream.
//!
//! A byte stream keeps neither of the trait's promises by itself: a write may take only part of
//! its buffer, and a read returns whatever bytes have arrived, so messages split and merge. This
//! wrapper writes every byte of each message (advancing past exactly what each write took) and
//! frames it (see [`frame`](super::frame)), so `recv` returns one whole message.
//!
//! Both directions are cancel-safe. A `recv` dropped mid-frame leaves the bytes it read in the
//! wrapper for the next `recv`. A `send_to_peer` dropped mid-frame leaves the rest of its frame
//! queued; the next `send_to_peer` writes it first, so the stream never carries a torn frame.
//! Sends and receives do not wait on each other: the stream is locked only for each poll.

use super::frame;
use super::{ConnAddr, ReliableOrderedStreamToTarget};
use async_trait::async_trait;
use bytes::{Buf, Bytes, BytesMut};
use citadel_io::tokio::io::{AsyncRead, AsyncWrite, ReadBuf};
use citadel_io::tokio::sync::Mutex;
use std::net::SocketAddr;
use std::pin::Pin;
use std::sync::{Mutex as PollLock, MutexGuard};

const READ_CHUNK: usize = 64 * 1024;

pub struct StreamWrapper<T> {
    io: PollLock<T>,
    /// Frame bytes accepted by `send_to_peer` and not yet taken by the stream.
    unsent: Mutex<BytesMut>,
    /// Bytes read and not yet returned as a whole message.
    unread: Mutex<BytesMut>,
}

impl<T: AsyncRead + AsyncWrite + Send + Unpin> From<T> for StreamWrapper<T> {
    fn from(this: T) -> Self {
        StreamWrapper {
            io: PollLock::new(this),
            unsent: Mutex::new(BytesMut::new()),
            unread: Mutex::new(BytesMut::new()),
        }
    }
}

impl<T> StreamWrapper<T> {
    fn io(&self) -> std::io::Result<MutexGuard<'_, T>> {
        self.io
            .lock()
            .map_err(|_| std::io::Error::other("a poll of the wrapped stream panicked"))
    }
}

impl<T: AsyncRead + AsyncWrite + Send + Unpin> StreamWrapper<T> {
    /// Writes all of `unsent`, removing from it exactly what each write took.
    async fn drain(&self, unsent: &mut BytesMut) -> std::io::Result<()> {
        while !unsent.is_empty() {
            let wrote = std::future::poll_fn(|cx| {
                let mut io = self.io()?;
                Pin::new(&mut *io).poll_write(cx, unsent)
            })
            .await?;
            if wrote == 0 {
                return Err(std::io::ErrorKind::WriteZero.into());
            }
            unsent.advance(wrote);
        }
        std::future::poll_fn(|cx| {
            let mut io = self.io()?;
            Pin::new(&mut *io).poll_flush(cx)
        })
        .await
    }

    /// Appends the next bytes the stream has to `unread`, no more than the current frame lacks.
    async fn fill(&self, unread: &mut BytesMut) -> std::io::Result<()> {
        let mut chunk = vec![0u8; frame::missing(unread)?.min(READ_CHUNK)];
        let read = std::future::poll_fn(|cx| {
            let mut io = self.io()?;
            let mut buf = ReadBuf::new(&mut chunk);
            Pin::new(&mut *io)
                .poll_read(cx, &mut buf)
                .map_ok(|()| buf.filled().len())
        })
        .await?;
        if read == 0 {
            return Err(std::io::Error::new(
                std::io::ErrorKind::UnexpectedEof,
                "the stream ended before a whole message",
            ));
        }
        unread.extend_from_slice(&chunk[..read]);
        Ok(())
    }
}

#[async_trait]
impl<T: AsyncRead + AsyncWrite + Send + Unpin> ReliableOrderedStreamToTarget for StreamWrapper<T> {
    async fn send_to_peer(&self, input: &[u8]) -> std::io::Result<()> {
        let mut unsent = self.unsent.lock().await;
        self.drain(&mut unsent).await?;
        frame::encode(input, &mut unsent)?;
        self.drain(&mut unsent).await
    }

    async fn recv(&self) -> std::io::Result<Bytes> {
        let mut unread = self.unread.lock().await;
        loop {
            if let Some(message) = frame::take(&mut unread)? {
                return Ok(message);
            }
            self.fill(&mut unread).await?;
        }
    }
}

impl<T: ConnAddr> ConnAddr for StreamWrapper<T> {
    fn local_addr(&self) -> std::io::Result<SocketAddr> {
        self.io()?.local_addr()
    }

    fn peer_addr(&self) -> std::io::Result<SocketAddr> {
        self.io()?.peer_addr()
    }
}
