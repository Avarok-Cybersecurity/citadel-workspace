//! The v3 frames on a new path (WIRE.md §3): the client's [`Resume`], the server's
//! [`ResumeAnswer`] and the client's confirmation, each one primary-stream frame opening with
//! [`MAGIC_V3`]. The magic tells a v3 first frame from a v2 reattach and from a key frame.

use super::answer::ResumeAnswer;
use super::given_up::{FrameDigest, GivenUp};
use super::wire::Resume;
use crate::proto::link::reattach::frame::read_frame;
use bytes::{Bytes, BytesMut};
use citadel_io::tokio::io::AsyncRead;
use citadel_io::NetworkError;
use citadel_user::serialization::SyncIO;
use serde::de::DeserializeOwned;
use serde::Serialize;
use sha3::{Digest, Sha3_256};

pub(crate) const MAGIC_V3: &[u8; 16] = b"citadel-reattac3";

/// A confirmation is a sealed digest and attempt: far under this.
const MAX_CONFIRM_LEN: usize = 512;

fn encode<T: Serialize + DeserializeOwned>(message: &T) -> Result<Bytes, NetworkError> {
    let body = message
        .serialize_to_vector()
        .map_err(|err| NetworkError::msg(err.into_string()))?;
    let mut frame = MAGIC_V3.to_vec();
    frame.extend_from_slice(&body);
    Ok(Bytes::from(frame))
}

/// `Some` when `body` opens with [`MAGIC_V3`]: then it must decode.
fn decode<T: Serialize + DeserializeOwned>(body: &[u8]) -> Option<Result<T, NetworkError>> {
    let rest = body.strip_prefix(MAGIC_V3.as_slice())?;
    Some(
        T::deserialize_from_owned_vector(rest.to_vec())
            .map_err(|err| NetworkError::msg(err.into_string())),
    )
}

fn undecodable(err: citadel_user::misc::AccountError) -> NetworkError {
    NetworkError::msg(err.into_string())
}

/// What follows the magic in a resume's frame: the resume, then the resumes it names, when it
/// names any ([`GivenUp::encoded`]).
fn resume_body(resume: &Resume) -> Result<Vec<u8>, NetworkError> {
    let mut body = resume.serialize_to_vector().map_err(undecodable)?;
    body.extend_from_slice(&resume.binding.given_up.encoded());
    Ok(body)
}

pub(crate) fn encode_resume(resume: &Resume) -> Result<Bytes, NetworkError> {
    let mut frame = MAGIC_V3.to_vec();
    frame.extend_from_slice(&resume_body(resume)?);
    Ok(Bytes::from(frame))
}

/// What both ends know a resume's frame by: SHA3-256 of every byte after its magic. A client
/// takes it of the frame it sends; a server, of the frame it read, which [`decode_resume`] gives
/// only when those bytes are exactly what the frame encodes to.
pub(crate) fn resume_digest(resume: &Resume) -> Result<FrameDigest, NetworkError> {
    Ok(Sha3_256::digest(resume_body(resume)?).into())
}

/// Reads [`resume_body`]: the resume, then the list after it, bounded before it is read
/// ([`GivenUp::decode`]). Bytes that are not exactly a resume's encoding are refused, so one
/// resume has one frame and one digest.
fn read_resume(body: &[u8]) -> Result<Resume, NetworkError> {
    let mut resume = Resume::deserialize_from_owned_vector(body.to_vec()).map_err(undecodable)?;
    let plain = resume.serialize_to_vector().map_err(undecodable)?;
    let named = body
        .strip_prefix(plain.as_slice())
        .ok_or_else(|| NetworkError::msg("a resume's frame is not its encoding"))?;
    resume.binding.given_up = GivenUp::decode(named)?;
    Ok(resume)
}

pub(crate) fn encode_answer(answer: &ResumeAnswer) -> Result<Bytes, NetworkError> {
    encode(answer)
}

pub(crate) fn encode_confirm(sealed: &[u8]) -> Result<Bytes, NetworkError> {
    encode(&sealed.to_vec())
}

/// A path's first frame, when it is a v3 resume.
pub(crate) fn decode_resume(body: &BytesMut) -> Option<Result<Resume, NetworkError>> {
    body.strip_prefix(MAGIC_V3.as_slice()).map(read_resume)
}

pub(crate) fn decode_answer(body: &[u8]) -> Result<ResumeAnswer, NetworkError> {
    decode(body).unwrap_or_else(|| Err(NetworkError::msg("the server did not answer the resume")))
}

/// Reads the client's confirmation: the next frame on the path, and nothing after it.
/// A frame's body read as a confirmation; `None` when it is not one (no v3 magic).
pub(crate) fn decode_confirm(body: &[u8]) -> Option<Result<Vec<u8>, NetworkError>> {
    decode::<Vec<u8>>(body)
}

pub(crate) async fn read_confirm<S: AsyncRead + Unpin>(
    io: &mut S,
) -> Result<Vec<u8>, NetworkError> {
    let body = read_frame(io, MAX_CONFIRM_LEN)
        .await
        .map_err(|err| NetworkError::generic(err.to_string()))?;
    decode::<Vec<u8>>(&body).unwrap_or_else(|| Err(NetworkError::msg("not a resume confirmation")))
}
