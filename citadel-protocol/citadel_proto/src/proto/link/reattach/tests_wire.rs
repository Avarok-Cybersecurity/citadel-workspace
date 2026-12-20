//! The reattach frames on the wire.

use super::*;

#[test]
fn the_frames_cross_the_wire_intact_and_are_told_from_a_key_frame() {
    let (token, (r, server)) = (ResumeToken::generate(), session_keys());
    let sent = frame(&token, &r, 1);
    let body = BytesMut::from(&encode_reattach(&sent).unwrap()[..]);
    let FirstFrame::Reattach(got) = sort_first_frame(body).unwrap() else {
        panic!("a reattach frame was not recognised");
    };
    assert_eq!(got.binding, sent.binding);
    assert!(proof_opens(
        &server,
        Integrity::Whole,
        &got.binding,
        &token,
        &got.proof
    ));

    let key_frame = BytesMut::from(&u128::MAX.to_be_bytes()[..]);
    assert!(matches!(
        sort_first_frame(key_frame.clone()).unwrap(),
        FirstFrame::Other(Preface::Frame(other)) if other == key_frame
    ));
    let mut garbled = BytesMut::from(&frame::MAGIC[..]);
    garbled.extend_from_slice(&[0xFF; 3]);
    assert!(sort_first_frame(garbled).is_err());

    let answers = [
        ReattachAnswer::Reattached(Reattached {
            latest_version: 4,
            received: 12,
        }),
        ReattachAnswer::Refused(ReattachRefused {
            reason: ReattachRefusal::GraceExpired,
        }),
    ];
    for answer in answers {
        assert_eq!(
            decode_answer(&encode_answer(&answer).unwrap()).unwrap(),
            answer
        );
    }
    assert!(decode_answer(&key_frame).is_err());
}

#[tokio::test]
async fn a_first_frame_is_read_without_taking_what_follows() {
    let (mut near, mut far) = tokio::io::duplex(1024);
    write_frame(&mut near, b"first").await.unwrap();
    write_frame(&mut near, b"second").await.unwrap();
    let first = read_frame(&mut far, MAX_FIRST_FRAME_LEN).await.unwrap();
    assert_eq!(&first[..], b"first");
    let second = read_frame(&mut far, MAX_FIRST_FRAME_LEN).await.unwrap();
    assert_eq!(&second[..], b"second");

    let (mut near, mut far) = tokio::io::duplex(64);
    let huge = u32::try_from(MAX_FIRST_FRAME_LEN + 1).unwrap();
    use citadel_io::tokio::io::AsyncWriteExt;
    near.write_all(&huge.to_be_bytes()).await.unwrap();
    let err = read_frame(&mut far, MAX_FIRST_FRAME_LEN).await.unwrap_err();
    assert_eq!(err.kind(), std::io::ErrorKind::InvalidData);
}
