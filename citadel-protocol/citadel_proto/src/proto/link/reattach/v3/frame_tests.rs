//! The v3 frames on the wire: each reads back as itself, a v2 reattach and a key frame are not
//! taken for one, and a signed resume fits the first frame a server reads.
//!
//! Control: decode without the magic check (`strip_prefix`) → the v2 frame is taken for a v3.

use super::admission_fixture::frame;
use super::answer::ResumeAnswer;
use super::frame::*;
use super::given_up::MAX_GIVEN_UP;
use super::wire::Resume;
use super::wire::ResumeRefusal;
use crate::proto::link::reattach::frame::{MAGIC, MAX_FIRST_FRAME_LEN};
use bytes::BytesMut;
use citadel_user::serialization::SyncIO;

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

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn naming(mut resume: Resume, seeds: std::ops::RangeInclusive<u8>) -> Resume {
    seeds.for_each(|seed| resume.binding.given_up.push([seed; 32]));
    resume
}

fn read(encoded: &[u8]) -> Result<Resume, citadel_io::NetworkError> {
    decode_resume(&BytesMut::from(encoded)).expect("a v3 frame")
}

/// A resume that names nothing is the frame every release reads: the magic, then the resume's
/// own encoding, and not a byte more.
#[test]
fn a_resume_that_names_nothing_is_framed_as_before() {
    let resume = frame(3, 9, 10);
    let mut expected = MAGIC_V3.to_vec();
    expected.extend_from_slice(&resume.serialize_to_vector().unwrap());
    assert_eq!(&encode_resume(&resume).unwrap()[..], expected.as_slice());
}

#[test]
fn a_resume_reads_back_with_the_resumes_it_names() {
    for last in 1..=MAX_GIVEN_UP as u8 {
        let resume = naming(frame(3, 9, 10), 1..=last);
        let encoded = encode_resume(&resume).unwrap();
        let plain = encode_resume(&frame(3, 9, 10)).unwrap();
        assert_eq!(encoded.len(), plain.len() + 1 + usize::from(last) * 32);
        assert!(encoded.starts_with(&plain), "the list follows the resume");
        assert_eq!(read(&encoded).unwrap(), resume);
    }
}

/// Both ends take the digest of the same bytes: every one after the magic. Pinned, so neither
/// end can change what it hashes without the other.
#[test]
fn a_frames_digest_is_of_every_byte_after_its_magic() {
    use sha3::{Digest, Sha3_256};
    let resume = naming(frame(3, 9, 10), 1..=2);
    let encoded = encode_resume(&resume).unwrap();
    let after_magic = &encoded[MAGIC_V3.len()..];
    let sent = resume_digest(&resume).unwrap();
    assert_eq!(sent, <[u8; 32]>::from(Sha3_256::digest(after_magic)));
    let received = resume_digest(&read(&encoded).unwrap()).unwrap();
    assert_eq!(received, sent, "the reader's digest is the sender's");
    assert_eq!(hex(&sent), NAMING_TWO);
    let plain = resume_digest(&frame(3, 9, 10)).unwrap();
    assert_eq!(hex(&plain), NAMING_NONE);
}

/// SHA3-256 of `frame(3, 9, 10)`'s bytes after the magic: naming `[1; 32]` and `[2; 32]`, and
/// naming nothing.
const NAMING_TWO: &str = "6ddb1f9a63605c903ec33f0d5ec2b11131b81e38417a2a7c65180e6ee448b5c0";
const NAMING_NONE: &str = "e8be7a922b03989c632b74b151338a67592fdcf9b9ba4a54eab5e5ac25c90752";

/// More than eight are refused where the frame is read, before any key of any session is asked
/// for, and so is a list whose length is not its count's.
#[test]
fn a_frame_that_names_nine_resumes_is_refused_as_it_is_read() {
    let plain = encode_resume(&frame(3, 9, 10)).unwrap().to_vec();
    let with = |count: u8, digests: usize| {
        let mut encoded = plain.clone();
        encoded.push(count);
        encoded.extend_from_slice(&vec![7u8; digests * 32]);
        encoded
    };
    assert!(read(&with(8, 8)).is_ok());
    assert!(read(&with(9, 9)).is_err(), "nine");
    assert!(read(&with(255, 255)).is_err(), "as many as a count holds");
    assert!(read(&with(2, 3)).is_err(), "more than it counts");
    assert!(read(&with(3, 2)).is_err(), "fewer than it counts");
    assert!(read(&with(0, 0)).is_err(), "a count of none");
}

/// One resume has one frame: bytes that read as a resume but are not its encoding are refused,
/// so a frame is never known by a digest its sender did not take.
#[test]
fn bytes_that_are_not_a_resumes_encoding_are_refused() {
    let mut encoded = encode_resume(&frame(3, 9, 10)).unwrap().to_vec();
    encoded.extend_from_slice(b"more");
    assert!(read(&encoded).is_err(), "bytes after the resume");
}
