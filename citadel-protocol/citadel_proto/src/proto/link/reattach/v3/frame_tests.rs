//! The v3 frames on the wire: each reads back as itself, a v2 reattach and a key frame are not
//! taken for one, and a signed resume fits the first frame a server reads.
//!
//! Control: decode without the magic check (`strip_prefix`) → the v2 frame is taken for a v3.

use super::admission_fixture::frame;
use super::answer::ResumeAnswer;
use super::frame::*;
use super::wire::ResumeRefusal;
use crate::proto::link::reattach::frame::{MAGIC, MAX_FIRST_FRAME_LEN};
use bytes::BytesMut;

#[test]
fn v3_frames_read_back_and_nothing_else_is_taken_for_one() {
    let mut resume = frame(0, 7, 0);
    resume.sig = vec![0x5A; 666];
    let encoded = encode_resume(&resume).unwrap();
    assert!(encoded.len() <= MAX_FIRST_FRAME_LEN);
    let read = decode_resume(&BytesMut::from(&encoded[..]))
        .unwrap()
        .unwrap();
    assert_eq!(read, resume);

    let answer = ResumeAnswer::Refused(ResumeRefusal::RateLimited);
    assert_eq!(
        decode_answer(&encode_answer(&answer).unwrap()).unwrap(),
        answer
    );

    let mut v2 = MAGIC.to_vec();
    v2.extend_from_slice(&encoded[MAGIC_V3.len()..]);
    assert!(decode_resume(&BytesMut::from(&v2[..])).is_none());
    assert!(decode_resume(&BytesMut::from(&[7u8; 64][..])).is_none());
    assert!(decode_answer(&v2).is_err());
}

#[citadel_io::tokio::test]
async fn a_confirmation_is_read_whole_and_nothing_after_it() {
    use crate::proto::link::reattach::frame::write_frame;
    use citadel_io::tokio::io::AsyncReadExt;
    let (mut client, mut server) = citadel_io::tokio::io::duplex(4096);
    let sealed = vec![0xC0; 80];
    write_frame(&mut client, &encode_confirm(&sealed).unwrap())
        .await
        .unwrap();
    write_frame(&mut client, b"journal").await.unwrap();
    assert_eq!(read_confirm(&mut server).await.unwrap(), sealed);
    let mut next = [0u8; 4];
    server.read_exact(&mut next).await.unwrap();
    assert_eq!(
        u32::from_be_bytes(next),
        7,
        "the next frame is the session's"
    );
    write_frame(&mut client, &encode_resume(&frame(0, 1, 0)).unwrap())
        .await
        .unwrap();
    assert!(read_confirm(&mut server).await.is_err());
}
