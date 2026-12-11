//! The in-memory link passes the same suite every transport must.

use citadel_multipath::conformance;
use citadel_multipath::memory::pair;
use citadel_multipath::{Cid, DeviceId, FrameLink, Instant};
use futures::executor::block_on;
use futures::task::{waker, ArcWake};
use std::future::Future;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::task::{Context, Poll};

const A: DeviceId = DeviceId {
    cid: Cid(1),
    device: [0; 16],
};
const B: DeviceId = DeviceId {
    cid: Cid(2),
    device: [0; 16],
};

#[test]
fn the_in_memory_link_conforms() {
    let (mut a, mut b, _control) = pair(A, B);
    block_on(conformance::full_suite(&mut a, &mut b));
}

struct Flag(AtomicBool);

impl ArcWake for Flag {
    fn wake_by_ref(arc_self: &Arc<Self>) {
        arc_self.0.store(true, Ordering::SeqCst);
    }
}

#[test]
fn a_receiver_waiting_on_a_link_that_goes_down_is_woken_with_an_error() {
    let (_a, mut b, control) = pair(A, B);
    let flag = Arc::new(Flag(AtomicBool::new(false)));
    let waker = waker(flag.clone());
    let mut cx = Context::from_waker(&waker);
    let waiting = b.recv();
    futures::pin_mut!(waiting);
    assert!(waiting.as_mut().poll(&mut cx).is_pending());
    control.go_down(Instant(1));
    assert!(
        flag.0.load(Ordering::SeqCst),
        "the waiting receiver was never woken"
    );
    assert!(matches!(
        waiting.as_mut().poll(&mut cx),
        Poll::Ready(Err(_))
    ));
}
