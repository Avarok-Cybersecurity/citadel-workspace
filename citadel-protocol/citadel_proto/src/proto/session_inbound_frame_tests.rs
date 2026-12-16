//! A frame's handling costs a future only when its handler awaits, and that future, allocated and
//! moved into the inbound `FuturesUnordered`, stays small.

use super::{finish_frame, InboundContext, PendingFrame};
use crate::proto::misc::native_io::NativeIO;
use citadel_crypt::ratchets::stacked::StackedRatchet;
use std::future::Future;

/// The largest the awaiting frame's future may be. The per-frame future was 9.4 KB while the
/// packet processor carried every handler's state inline, and 544 bytes once they were boxed.
/// With the packet handler boxed in `finish_frame` it is under 400 bytes, built for tests or not.
const MAX_FRAME_FUTURE_BYTES: usize = 1024;

/// The size of the future `handler` returns, without making one.
fn future_size<A, B, F: Future>(_handler: &impl Fn(A, B) -> F) -> usize {
    std::mem::size_of::<F>()
}

#[test]
fn an_awaiting_frame_s_future_stays_small() {
    let size = future_size::<&InboundContext<'static, StackedRatchet, NativeIO>, PendingFrame, _>(
        &finish_frame::<StackedRatchet, NativeIO>,
    );
    println!("awaiting frame's future: {size} bytes");
    assert!(
        size <= MAX_FRAME_FUTURE_BYTES,
        "the awaiting frame's future is {size} bytes, over {MAX_FRAME_FUTURE_BYTES}"
    );
}
