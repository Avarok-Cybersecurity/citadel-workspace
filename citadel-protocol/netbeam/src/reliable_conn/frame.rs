//! The frame a byte stream carries one [`ReliableOrderedStreamToTarget`] message in.
//!
//! A 4-byte big-endian length, then that many payload bytes: the default framing of
//! `tokio_util`'s `LengthDelimitedCodec`, so a peer framing with that codec interoperates.
//! Pure: no I/O, so the stream that moves the bytes can be anything.
//!
//! [`ReliableOrderedStreamToTarget`]: super::ReliableOrderedStreamToTarget

use bytes::{Buf, BufMut, Bytes, BytesMut};

pub(crate) const HEADER_LEN: usize = 4;

/// The largest payload a frame may carry, in either direction. `LengthDelimitedCodec`'s default
/// bound, so a frame we send is one a codec peer accepts, and a length a peer claims cannot make
/// the reader hold more than this.
pub const MAX_FRAME_LEN: usize = 8 * 1024 * 1024;

fn too_long(len: usize) -> std::io::Error {
    std::io::Error::new(
        std::io::ErrorKind::InvalidData,
        format!("frame of {len} bytes exceeds the {MAX_FRAME_LEN}-byte bound"),
    )
}

/// Appends `payload` to `out` as one frame.
pub(crate) fn encode(payload: &[u8], out: &mut BytesMut) -> std::io::Result<()> {
    if payload.len() > MAX_FRAME_LEN {
        return Err(too_long(payload.len()));
    }
    let len = u32::try_from(payload.len()).map_err(|_| too_long(payload.len()))?;
    out.reserve(HEADER_LEN + payload.len());
    out.put_u32(len);
    out.put_slice(payload);
    Ok(())
}

fn declared_len(buf: &[u8]) -> std::io::Result<Option<usize>> {
    let Some(header) = buf.get(..HEADER_LEN) else {
        return Ok(None);
    };
    let len = u32::from_be_bytes([header[0], header[1], header[2], header[3]]) as usize;
    if len > MAX_FRAME_LEN {
        return Err(too_long(len));
    }
    Ok(Some(len))
}

/// Removes and returns the first whole frame's payload from `buf`, or `None` while it is still
/// incomplete. Fails on a declared length above [`MAX_FRAME_LEN`].
pub(crate) fn take(buf: &mut BytesMut) -> std::io::Result<Option<Bytes>> {
    let Some(len) = declared_len(buf)? else {
        return Ok(None);
    };
    if buf.len() < HEADER_LEN + len {
        return Ok(None);
    }
    buf.advance(HEADER_LEN);
    Ok(Some(buf.split_to(len).freeze()))
}

/// How many more bytes complete the first frame in `buf` (at least one while it is incomplete).
/// The reader grows its buffer by what arrives, never by what a header claims.
pub(crate) fn missing(buf: &[u8]) -> std::io::Result<usize> {
    Ok(match declared_len(buf)? {
        None => HEADER_LEN - buf.len(),
        Some(len) => (HEADER_LEN + len).saturating_sub(buf.len()),
    })
}
