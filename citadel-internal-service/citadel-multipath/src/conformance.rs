//! What every `FrameLink` must do, as checks any implementation's tests call
//! with a freshly connected pair. The same suite runs over every transport.
//! Each server capability has its own suite: `mailbox` and `forwarder`.

pub mod forwarder;
pub mod mailbox;

use crate::link::{Frame, FrameLink, LinkHealth};
use alloc::vec;
use alloc::vec::Vec;

/// A connected link is not down.
pub fn starts_usable<L: FrameLink>(link: &L) {
    assert!(
        !matches!(link.health(), LinkHealth::Down { .. }),
        "a fresh link reports {:?}",
        link.health()
    );
}

/// Frames arrive whole, in both directions.
pub async fn round_trips<L: FrameLink, M: FrameLink>(a: &mut L, b: &mut M) {
    let there = Frame(vec![1, 2, 3]);
    a.send(there.clone()).await.expect("a -> b send");
    assert_eq!(b.recv().await.expect("b recv"), there);
    let back = Frame(vec![9; 17]);
    b.send(back.clone()).await.expect("b -> a send");
    assert_eq!(a.recv().await.expect("a recv"), back);
}

/// `count` frames sent back to back arrive in the order sent.
pub async fn keeps_order<L: FrameLink, M: FrameLink>(a: &mut L, b: &mut M, count: u32) {
    for n in 0..count {
        a.send(Frame(n.to_be_bytes().to_vec())).await.expect("send");
    }
    for n in 0..count {
        assert_eq!(
            b.recv().await.expect("recv").0,
            n.to_be_bytes().to_vec(),
            "frame {n} out of order"
        );
    }
}

/// An empty frame, a one-byte frame and a `large`-byte frame each arrive intact.
pub async fn carries_any_size<L: FrameLink, M: FrameLink>(a: &mut L, b: &mut M, large: usize) {
    let large: Vec<u8> = (0..large).map(|i| (i % 251) as u8).collect();
    for frame in [Frame(Vec::new()), Frame(vec![0x5a]), Frame(large)] {
        a.send(frame.clone()).await.expect("send");
        assert_eq!(
            b.recv().await.expect("recv"),
            frame,
            "a {}-byte frame changed in transit",
            frame.0.len()
        );
    }
}

/// Every check above, in order.
pub async fn full_suite<L: FrameLink, M: FrameLink>(a: &mut L, b: &mut M) {
    starts_usable(a);
    starts_usable(b);
    round_trips(a, b).await;
    keeps_order(a, b, 64).await;
    keeps_order(b, a, 64).await;
    carries_any_size(a, b, 64 * 1024).await;
}
