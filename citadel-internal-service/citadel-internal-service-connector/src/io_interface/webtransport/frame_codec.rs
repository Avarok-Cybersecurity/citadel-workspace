//! The frame format on every WebTransport stream between the page and the agent: a u32
//! big-endian length, then that many bytes. A WebTransport stream is a byte stream with no
//! message boundaries of its own, and the control payloads are the same JSON texts a WebSocket
//! carries one per frame today, so the length restores the boundary.
//!
//! The bound is tungstenite's default maximum message size, so a payload the WebSocket accepts
//! is accepted here and nothing larger is: a peer cannot make the agent allocate more than this
//! for one frame by declaring a huge length.

use citadel_io::tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use std::io;

/// The largest frame either side may declare: 64 MiB, tungstenite's `max_message_size`.
pub const MAX_FRAME_BYTES: usize = 64 << 20;

/// Why a declared length is refused before anything is allocated for it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FrameError {
    /// A zero-length frame carries no payload; no sender produces one.
    Empty,
    TooLarge(usize),
}

impl From<FrameError> for io::Error {
    fn from(err: FrameError) -> Self {
        let why = match err {
            FrameError::Empty => "a WebTransport frame declared zero length".to_string(),
            FrameError::TooLarge(n) => {
                format!("a WebTransport frame declared {n} bytes, over the {MAX_FRAME_BYTES}-byte limit")
            }
        };
        io::Error::new(io::ErrorKind::InvalidData, why)
    }
}

/// The payload length a header declares, if it is one this side will read.
pub fn declared_len(header: [u8; 4]) -> Result<usize, FrameError> {
    let len = u32::from_be_bytes(header) as usize;
    match len {
        0 => Err(FrameError::Empty),
        n if n > MAX_FRAME_BYTES => Err(FrameError::TooLarge(n)),
        n => Ok(n),
    }
}

/// The header for a payload of `len` bytes, refusing what the other side would refuse.
pub fn header_for(len: usize) -> Result<[u8; 4], FrameError> {
    match len {
        0 => Err(FrameError::Empty),
        n if n > MAX_FRAME_BYTES => Err(FrameError::TooLarge(n)),
        n => Ok((n as u32).to_be_bytes()),
    }
}

/// Read one frame; `Ok(None)` when the stream ended cleanly between frames.
pub async fn read_frame<R: AsyncRead + Unpin>(reader: &mut R) -> io::Result<Option<Vec<u8>>> {
    let mut header = [0u8; 4];
    let mut got = 0;
    while got < header.len() {
        match reader.read(&mut header[got..]).await? {
            0 if got == 0 => return Ok(None),
            0 => return Err(io::Error::from(io::ErrorKind::UnexpectedEof)),
            n => got += n,
        }
    }
    let len = declared_len(header)?;
    let mut payload = vec![0u8; len];
    reader.read_exact(&mut payload).await?;
    Ok(Some(payload))
}

/// Write one frame and flush it, so a small control message is not held back.
pub async fn write_frame<W: AsyncWrite + Unpin>(writer: &mut W, payload: &[u8]) -> io::Result<()> {
    let header = header_for(payload.len())?;
    writer.write_all(&header).await?;
    writer.write_all(payload).await?;
    writer.flush().await
}

#[cfg(test)]
#[path = "frame_codec_tests.rs"]
mod tests;
