use super::*;

const PHONE: DeviceId = [1; 16];
const LAPTOP: DeviceId = [2; 16];

fn copy(from: DeviceId, seq: u64, body: Vec<u8>) -> MailboxCopy {
    MailboxCopy {
        from_cid: 7,
        from_device: from,
        seq,
        body,
    }
}

fn ours(to: DeviceId) -> Vec<u8> {
    encode(&OwnFrame {
        to,
        about: Some(9),
        frame: b"frame".to_vec(),
    })
}

#[test]
fn a_frame_reads_back_as_it_was_written() {
    for about in [Some(9), None] {
        let frame = OwnFrame {
            to: PHONE,
            about,
            frame: b"bytes".to_vec(),
        };
        assert_eq!(decode(&encode(&frame)), Some(frame));
    }
}

#[test]
fn a_body_that_is_not_ilms_is_not_read_as_a_frame() {
    assert_eq!(decode(b"hello, a mailbox message of some other kind"), None);
    assert_eq!(decode(b"ILM1"), None);
}

#[test]
fn each_sender_is_committed_through_its_highest_seq() {
    let items = [
        copy(PHONE, 3, ours(LAPTOP)),
        copy(PHONE, 1, ours(LAPTOP)),
        copy(LAPTOP, 5, ours(PHONE)),
    ];
    assert_eq!(commit_through(&items), vec![(7, PHONE, 3), (7, LAPTOP, 5)]);
}
