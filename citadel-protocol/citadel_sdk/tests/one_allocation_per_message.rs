//! How many message-sized allocations a message costs each end of a C2S connection: at most one
//! to send (the buffer the application writes it into, which is sealed in place and written as it
//! is, then goes back to the pool) and at most one to receive (the read buffer the frame arrives
//! in, which is decrypted in place and handed to the application as a view).
//!
//! The client and the server run on their own single-thread runtimes, on their own threads, and
//! this binary's allocator counts per thread, so each side's count is its own. Only allocations of
//! at least the payload's size are counted: those are the ones that can hold a message's bytes;
//! channel nodes, futures and headers are far smaller. A received payload must also lie inside
//! the read buffer: a copy taken from the pool allocates nothing, so a count alone cannot see it.
#![cfg(all(feature = "localhost-testing", not(target_family = "wasm")))]

use citadel_io::tokio;
use citadel_sdk::prefabs::client::single_connection::SingleClientServerConnectionKernel;
use citadel_sdk::prefabs::client::DefaultServerConnectionSettingsBuilder;
use citadel_sdk::prelude::*;
use citadel_sdk::test_common::server_info_reactive;
use futures::StreamExt;
use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use uuid::Uuid;

/// The payload: under the decoder's 64 KiB read-ahead, so a frame is read into one buffer (a larger
/// frame's buffer grows as it arrives; see `PrimaryFrameDecoder`). A sent frame may go back to
/// the pool and be the next message's buffer, so sending can cost less than one allocation.
const PAYLOAD: usize = 20 * 1024;
/// Messages before counting starts (connection set-up, first rekeys), then messages counted.
const WARM_UP: usize = 50;
const COUNTED: usize = 400;

static THRESHOLD: AtomicUsize = AtomicUsize::new(usize::MAX);

/// The most recent message-sized allocations of a thread, as (start, length).
const RECENT: usize = 64;

thread_local! {
    static LARGE: Cell<u64> = const { Cell::new(0) };
    static RECENT_AT: [Cell<(usize, usize)>; RECENT] = const { [const { Cell::new((0, 0)) }; RECENT] };
}

struct PerThread;

// SAFETY: every call forwards to `System` with the caller's layout unchanged; what is noted goes
// to const-initialised thread-locals, written without allocating, that never influence allocation.
unsafe impl GlobalAlloc for PerThread {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        note(unsafe { System.alloc(layout) }, layout.size())
    }
    unsafe fn alloc_zeroed(&self, layout: Layout) -> *mut u8 {
        note(unsafe { System.alloc_zeroed(layout) }, layout.size())
    }
    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        unsafe { System.dealloc(ptr, layout) }
    }
    unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, new_size: usize) -> *mut u8 {
        note(unsafe { System.realloc(ptr, layout, new_size) }, new_size)
    }
}

fn note(at: *mut u8, size: usize) -> *mut u8 {
    if size >= THRESHOLD.load(Ordering::Relaxed) {
        let _ = LARGE.try_with(|large| {
            let n = large.get();
            large.set(n + 1);
            let _ =
                RECENT_AT.try_with(|recent| recent[n as usize % RECENT].set((at as usize, size)));
        });
    }
    at
}

/// Whether `at` lies inside, and not at the start of, one of this thread's recent message-sized
/// allocations: a received payload left in the buffer its frame was read into is, behind the
/// frame's headers; a payload copied out into a buffer of its own starts that buffer.
fn inside_a_read_buffer(at: *const u8) -> bool {
    let at = at as usize;
    RECENT_AT.with(|recent| {
        recent.iter().any(|slot| {
            let (start, len) = slot.get();
            at > start && at < start + len
        })
    })
}

#[global_allocator]
static GLOBAL: PerThread = PerThread;

fn large_so_far() -> u64 {
    LARGE.with(Cell::get)
}

/// Runs `node` on a single-thread runtime of its own thread.
fn on_own_thread<F: std::future::Future>(
    node: impl FnOnce() -> F + Send + 'static,
) -> std::thread::JoinHandle<()> {
    std::thread::spawn(move || {
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        // Nodes bind their sockets as they are built: inside the runtime.
        let node = {
            let _entered = rt.enter();
            node()
        };
        let _ = rt.block_on(node);
    })
}

#[test]
fn a_message_costs_one_allocation_to_send_and_one_to_receive() {
    THRESHOLD.store(PAYLOAD, Ordering::Relaxed);
    let total = WARM_UP + COUNTED;
    let received = Arc::new(AtomicUsize::new(usize::MAX));
    let sent = Arc::new(AtomicUsize::new(usize::MAX));

    let (address_tx, address_rx) = std::sync::mpsc::channel();
    let copied = Arc::new(AtomicUsize::new(0));
    let (received_c, copied_c) = (received.clone(), copied.clone());
    let server = on_own_thread(move || {
        let (server, address) = server_info_reactive::<_, _, StackedRatchet>(
            move |mut connection| {
                let (received, copied) = (received_c.clone(), copied_c.clone());
                async move {
                    let (_tx, mut rx) = connection.take_channel().unwrap().split();
                    let mut counted_from = 0;
                    for n in 0..total {
                        if n == WARM_UP {
                            counted_from = large_so_far();
                        }
                        let message = rx.next().await.expect("the client sends them all");
                        assert_eq!(message.len(), PAYLOAD);
                        if n >= WARM_UP && !inside_a_read_buffer(message.as_ref().as_ptr()) {
                            let _ = copied.fetch_add(1, Ordering::SeqCst);
                        }
                    }
                    received.store((large_so_far() - counted_from) as usize, Ordering::SeqCst);
                    Ok(())
                }
            },
            |_| {},
        );
        address_tx.send(address).unwrap();
        server
    });
    let server_address = address_rx.recv().unwrap();

    let (sent_c, received_c) = (sent.clone(), received.clone());
    let client = on_own_thread(move || {
        let settings = DefaultServerConnectionSettingsBuilder::transient_with_id(
            server_address,
            Uuid::new_v4(),
            CertVerification::SelfSignedAccepted,
        )
        .with_udp_mode(UdpMode::Disabled)
        .build()
        .unwrap();
        let kernel = SingleClientServerConnectionKernel::new(settings, move |mut connection| {
            let (sent, received) = (sent_c.clone(), received_c.clone());
            async move {
                let (mut tx, _rx) = connection.take_channel().unwrap().split();
                let mut counted_from = 0;
                for n in 0..total {
                    if n == WARM_UP {
                        counted_from = large_so_far();
                    }
                    let mut message = tx.message_buffer(PAYLOAD);
                    message.as_mut()[..8].copy_from_slice(&(n as u64).to_be_bytes());
                    tx.send(message).await?;
                }
                sent.store((large_so_far() - counted_from) as usize, Ordering::SeqCst);
                // The connection stays up until the server has read everything.
                while received.load(Ordering::SeqCst) == usize::MAX {
                    tokio::time::sleep(std::time::Duration::from_millis(20)).await;
                }
                drop(tx);
                connection.shutdown_kernel().await
            }
        });
        citadel_sdk::test_common::node_builder()
            .with_link_manager(LinkManagerMode::Legacy)
            .with_stun_servers(citadel_sdk::test_common::LOCALHOST_STUN_SERVERS)
            .with_direct_path(DirectPathPolicy::CONSERVATIVE)
            .with_max_security_level(citadel_sdk::test_common::localhost_max_security_level())
            .build(kernel)
            .unwrap()
    });
    client.join().expect("the client thread");
    let sent = sent.load(Ordering::SeqCst);
    let received = received.load(Ordering::SeqCst);
    drop(server);
    println!(
        "message-sized allocations per message: send {:.3}, receive {:.3}",
        sent as f64 / COUNTED as f64,
        received as f64 / COUNTED as f64
    );
    assert!(
        sent <= COUNTED,
        "sending allocated {sent} times for {COUNTED} messages"
    );
    let copied = copied.load(Ordering::SeqCst);
    // A message that rides a rekey (in its `AliceToBob`) is decoded with the key material, and
    // copied: one in the few hundred messages between rekeys. Every other one is a view.
    assert!(
        copied <= COUNTED / 100,
        "{copied} of {COUNTED} received payloads were copied out of their read buffer"
    );
    assert!(
        received <= COUNTED,
        "receiving allocated {received} times for {COUNTED} messages"
    );
}
