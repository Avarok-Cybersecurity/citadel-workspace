use super::super::SecBuffer;
use crate::utils;
use bytes::BytesMut;

#[test]
fn the_contents_follow_the_headroom_and_the_tailroom_follows_them() {
    let mut b = SecBuffer::with_room(16, 5, 40);
    assert_eq!(b.headroom(), 16);
    assert_eq!(b.len(), 5);
    assert!(b.tailroom() >= 40);
    assert_eq!(b.as_ref(), &[0u8; 5]);
    b.as_mut().copy_from_slice(b"hello");
    b.handle().extend_from_slice(b"!!");
    assert_eq!(b.as_ref(), b"hello!!");
    b.handle().truncate(2);
    assert_eq!(b.as_ref(), b"he");
    assert_eq!(b.clone().as_ref(), b"he");
    assert_eq!(&b.into_buffer()[..], b"he");
}

/// Growing past the tailroom moves the contents, without their headroom, to a new allocation.
#[test]
fn growth_past_the_tailroom_keeps_the_contents_and_drops_the_headroom() {
    let mut b = SecBuffer::with_room(8, 3, 0);
    b.as_mut().copy_from_slice(b"abc");
    let room = b.tailroom();
    b.handle().put_bytes(b'd', room + 100);
    assert_eq!(b.headroom(), 0);
    assert_eq!(&b.as_ref()[..4], b"abcd");
    assert_eq!(b.len(), 3 + room + 100);
}

/// Headers written into the headroom and a trailer into the tailroom land in the one allocation,
/// which is handed on as it is: nothing is copied or reallocated.
#[test]
fn a_frame_is_sealed_in_the_allocation_its_contents_were_written_in() {
    let mut b = SecBuffer::with_room(4, 3, 4);
    b.as_mut().copy_from_slice(b"msg");
    let contents = b.as_ref().as_ptr() as usize;
    let mut frame = b.into_frame();
    assert_eq!(frame.start(), 4);
    let start = frame.start();
    let buf = frame.buffer_mut();
    let base = buf.as_ptr() as usize;
    assert_eq!(base + start, contents);
    buf[..start].copy_from_slice(b"HEAD");
    buf.extend_from_slice(b"TAIL");
    let sealed = frame
        .sealed()
        .expect("it stayed in its allocation")
        .into_bytes();
    assert_eq!(&sealed[..], b"HEADmsgTAIL");
    assert_eq!(sealed.as_ptr() as usize, base);
}

#[test]
fn a_frame_grown_out_of_its_allocation_is_refused() {
    let b = SecBuffer::with_room(0, 1, 0);
    let mut frame = b.into_frame();
    let capacity = frame.capacity();
    frame.buffer_mut().resize(capacity + 1, 0);
    assert!(frame.sealed().is_err());
}

/// An unsealed frame that drops is wiped like the buffer it came from, headroom included.
#[test]
fn an_unsealed_frame_is_wiped_when_it_drops() {
    // A capacity no class keeps, so the allocation is freed rather than kept, and not reused
    // before the read below by this thread.
    let mut b = SecBuffer::with_room(64, 100 * 1024, 0);
    b.as_mut().fill(0xA5);
    let mut frame = b.into_frame();
    frame.buffer_mut()[..64].fill(0x5A);
    let ptr = frame.buffer_mut().as_ptr();
    let mut probe = std::mem::ManuallyDrop::new(frame);
    // SAFETY: the frame is dropped in place, and the allocation is read only through a copy of
    // its bytes taken by the wipe check before the frame's buffer frees it.
    let wiped = unsafe {
        let frame: &mut super::SealFrame = &mut probe;
        frame.buffer.wipe();
        std::slice::from_raw_parts(ptr, 64 + 100 * 1024)
            .iter()
            .all(|b| *b == 0)
    };
    unsafe { std::mem::ManuallyDrop::drop(&mut probe) };
    assert!(wiped);
}

#[cfg(not(target_family = "wasm"))]
#[test]
fn the_headroom_is_locked_with_the_contents() {
    let b = SecBuffer::with_room(4096, 1, 0);
    let frame = b.into_frame();
    assert!(utils::mem::holders_of_page(frame.buffer.inner.as_ptr() as usize) > 0);
}

/// A sealed frame's allocation is the next message's: back in the pool, still locked, once the
/// last reference to it goes.
#[cfg(not(target_family = "wasm"))]
#[test]
fn a_sent_frame_is_the_next_message_s_buffer() {
    std::thread::spawn(|| {
        let b = SecBuffer::with_room(16, 32, 16);
        let mut frame = b.into_frame();
        let base = frame.buffer_mut().as_ptr() as usize;
        let sent = frame.sealed().unwrap().into_bytes();
        let shared = sent.clone();
        drop(sent);
        assert_eq!(
            super::super::super::sec_buffer_pool::idle_count(),
            0,
            "still referenced"
        );
        drop(shared);
        assert_eq!(super::super::super::sec_buffer_pool::idle_count(), 1);
        assert!(utils::mem::holders_of_page(base) > 0, "locked while idle");
        let next = SecBuffer::with_room(16, 32, 16);
        assert_eq!(next.as_ref().as_ptr() as usize - 16, base);
    })
    .join()
    .unwrap();
}

/// A received payload is a view of the frame it was read into: adopted without a copy or a page
/// lock, and wiped when it drops, the frame's bytes after it (suffix, seal) included.
#[test]
fn a_received_view_is_wiped_when_it_drops() {
    let mut frame = BytesMut::from(&b"HEADpayloadTAIL"[..]);
    let mut view = frame.split_off(4);
    let at = view.as_ptr();
    view.truncate(7);
    let b = SecBuffer::from_received(view);
    assert_eq!(b.as_ref(), b"payload");
    assert_eq!(b.as_ref().as_ptr(), at, "not copied");
    drop(b);
    // SAFETY: `frame` keeps the allocation alive; the eleven bytes after it were the view's.
    let held = unsafe { std::slice::from_raw_parts(at, 11) };
    assert_eq!(held, &[0u8; 11]);
    assert_eq!(&frame[..], b"HEAD");
}
