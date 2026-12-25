//! One length-framed packet read from or written to a stream, before the session's own framing
//! takes over.

use super::primary_frame::PrimaryFrameDecoder;
use crate::error::NetworkError;
use bytes::Bytes;
use citadel_io::tokio::io::{AsyncRead, AsyncWrite};
use citadel_io::tokio_stream::StreamExt;
use citadel_io::tokio_util::codec::{FramedRead, LengthDelimitedCodec};
use citadel_io::{error, ErrorCode};
use futures::SinkExt;
use serde::de::DeserializeOwned;
use serde::Serialize;

/// Reads one frame of at most `max_len` bytes from `io` and decodes it as a `D`.
pub async fn read_one_packet_as_framed<S: AsyncRead + Unpin, D: DeserializeOwned + Serialize>(
    io: S,
    max_len: usize,
) -> Result<(S, D), NetworkError> {
    let mut framed = FramedRead::new(io, PrimaryFrameDecoder::new(max_len));
    let packet = framed
        .next()
        .await
        .ok_or_else(|| error!(ErrorCode::FirstPacketUnavailable))??;
    let deser = citadel_user::serialization::SyncIO::deserialize_from_vector(&packet)
        .map_err(|err| NetworkError::generic(err.into_string()))?;
    Ok((framed.into_inner(), deser))
}

pub async fn write_one_packet<S: AsyncWrite + Unpin, R: Into<Bytes>>(
    io: S,
    packet: R,
) -> Result<S, NetworkError> {
    let packet = packet.into();
    let mut framed = LengthDelimitedCodec::builder().new_write(io);
    framed
        .send(packet.clone())
        .await
        .map_err(|err| NetworkError::generic(err.to_string()))?;
    // tokio-util 0.7.20 also encodes `&[u8]`, so the item a flush is for must be named.
    SinkExt::<Bytes>::flush(&mut framed)
        .await
        .map_err(|err| NetworkError::generic(err.to_string()))?;
    Ok(framed.into_inner())
}
