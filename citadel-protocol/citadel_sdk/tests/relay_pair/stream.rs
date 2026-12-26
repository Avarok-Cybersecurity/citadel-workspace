//! The numbered message stream the relay-pair tests write and read back in order.
use citadel_sdk::prelude::*;
use futures::StreamExt;

pub fn data(seq: u32) -> Vec<u8> {
    let mut out = vec![0u8];
    out.extend_from_slice(&seq.to_be_bytes());
    out
}

pub fn end(total: u32) -> Vec<u8> {
    let mut out = vec![1u8];
    out.extend_from_slice(&total.to_be_bytes());
    out
}

/// Reads a stream written with [`data`]/[`end`]: every sequence number exactly once, in order.
pub async fn receive_in_order(rx: &mut PeerChannelRecvHalf<StackedRatchet>, who: usize) -> u32 {
    receive_in_order_counted(rx, who, &std::sync::atomic::AtomicU32::new(0)).await
}

/// [`receive_in_order`], publishing in `seen` how many have arrived so far.
pub async fn receive_in_order_counted(
    rx: &mut PeerChannelRecvHalf<StackedRatchet>,
    who: usize,
    seen: &std::sync::atomic::AtomicU32,
) -> u32 {
    let mut next = 0u32;
    loop {
        let msg = rx.next().await.expect("channel closed mid-stream");
        let bytes = msg.as_ref();
        let n = u32::from_be_bytes(bytes[1..5].try_into().unwrap());
        match bytes[0] {
            0 => {
                assert_eq!(n, next, "peer {who}: message out of order or duplicated");
                next += 1;
                seen.store(next, std::sync::atomic::Ordering::SeqCst);
            }
            _ => {
                assert_eq!(
                    n, next,
                    "peer {who}: messages missing before the end marker"
                );
                return next;
            }
        }
    }
}
