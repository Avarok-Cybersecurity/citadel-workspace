//! A swap frame's count acts only when it opened under the session, for this resume and this
//! direction (SWAP.md §2, design change): a tampered, replayed or reflected one is refused.
//!
//! Control: compare nothing after opening in `read_swap` (accept any frame that opens) → the
//! other-attempt, other-path and reflected frames read as swaps. The tampered count rests on the
//! seal `answer_tests` controls (`sealed` unencrypted).

use super::*;
use crate::proto::link::reattach::tests::session_keys;

fn binding(from_client: bool) -> SwapBinding {
    SwapBinding {
        attempt: 9,
        path_nonce: [7; 32],
        from_client,
    }
}

#[test]
fn each_frame_opens_for_its_own_resume_and_direction() {
    let (client, server) = session_keys();
    for frame in [
        SwapFrame::Cutover { sent: 41 },
        SwapFrame::Rewind { after: 12 },
        SwapFrame::Mark { after: 12 },
    ] {
        let raw = seal_swap(&server, &binding(false), frame).unwrap();
        assert_eq!(read_swap(&client, &binding(false), &raw), Read::Swap(frame));
    }
}

#[test]
fn a_frame_for_another_resume_or_the_other_direction_is_refused() {
    let (client, server) = session_keys();
    let raw = seal_swap(&server, &binding(false), SwapFrame::Cutover { sent: 41 }).unwrap();
    let other_attempt = SwapBinding {
        attempt: 10,
        ..binding(false)
    };
    let other_path = SwapBinding {
        path_nonce: [8; 32],
        ..binding(false)
    };
    for other in [other_attempt, other_path, binding(true)] {
        assert_eq!(read_swap(&client, &other, &raw), Read::Refused, "{other:?}");
    }
}

#[test]
fn a_tampered_count_or_another_sessions_frame_is_refused() {
    let ((client, server), (_, stranger)) = (session_keys(), session_keys());
    let mut raw = seal_swap(&server, &binding(false), SwapFrame::Cutover { sent: 41 })
        .unwrap()
        .to_vec();
    let last = raw.len() - 1;
    raw[last] ^= 1;
    assert_eq!(read_swap(&client, &binding(false), &raw), Read::Refused);
    let foreign = seal_swap(&stranger, &binding(false), SwapFrame::Cutover { sent: 1 }).unwrap();
    assert_eq!(read_swap(&client, &binding(false), &foreign), Read::Refused);
}

#[test]
fn a_frame_of_the_session_is_not_a_swap_frame() {
    let (client, _) = session_keys();
    assert_eq!(
        read_swap(&client, &binding(false), b"a session frame"),
        Read::Other
    );
}
