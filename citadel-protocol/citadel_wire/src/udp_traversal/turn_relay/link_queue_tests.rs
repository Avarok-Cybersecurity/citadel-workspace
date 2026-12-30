use super::*;
use crate::udp_traversal::turn_relay::codec::{
    build, classify, encode_channel_data, stream_frame_len, Attr, Inbound, TransactionId,
    CLASS_INDICATION, CLASS_REQUEST, METHOD_REFRESH, METHOD_SEND,
};
use citadel_io::tokio;
use citadel_io::tokio::io::AsyncReadExt;

/// 1 Mbit/s: a call's sound and picture.
const EVERY: Duration = Duration::from_millis(8);
const DATAGRAM: usize = 1_000;

fn relayed(number: u32) -> Vec<u8> {
    let mut payload = vec![0; DATAGRAM];
    payload[..4].copy_from_slice(&number.to_be_bytes());
    encode_channel_data(CHANNEL_MIN, &payload, true).unwrap()
}

fn request() -> Vec<u8> {
    build(
        METHOD_REFRESH,
        CLASS_REQUEST,
        TransactionId::new(),
        &[],
        None,
        false,
    )
    .unwrap()
    .raw
}

/// A line of half what is sent: what comes out of it is fresh, and the request came too.
#[tokio::test(start_paused = true)]
async fn a_datagram_that_waited_too_long_is_not_relayed_and_a_request_always_leaves() {
    // The stream holds two datagrams beyond the one being written.
    let (near, mut far) = tokio::io::duplex(2 * DATAGRAM);
    let (tx, rx) = link_queue(2_048);
    let writer = tokio::spawn(stream_writer(near, rx));
    let started = Instant::now();
    let sender = tokio::spawn(async move {
        for number in 0..1_000 {
            tx.try_send(relayed(number)).unwrap();
            if number == 500 {
                tx.send(request()).await.unwrap();
            }
            tokio::time::sleep(EVERY).await;
        }
    });
    let (mut requests, mut datagrams, mut oldest) = (0, 0, Duration::ZERO);
    loop {
        let mut header = [0; 4];
        if far.read_exact(&mut header).await.is_err() {
            break;
        }
        let mut frame = vec![0; stream_frame_len(header).unwrap()];
        frame[..4].copy_from_slice(&header);
        far.read_exact(&mut frame[4..]).await.unwrap();
        tokio::time::sleep(EVERY * 2).await;
        match classify(&frame).unwrap() {
            Inbound::Stun => requests += 1,
            Inbound::ChannelData { payload, .. } => {
                datagrams += 1;
                let number = u32::from_be_bytes(payload[..4].try_into().unwrap());
                oldest = oldest.max(started.elapsed() - EVERY * number);
            }
        }
    }
    sender.await.unwrap();
    writer.await.unwrap();
    assert_eq!(requests, 1);
    assert!(datagrams > 450, "{datagrams} of the 500 the line takes");
    // Those already past the queue, being written, in the stream and being read, take 16 ms each.
    assert!(oldest < RELAYED_PATIENCE + EVERY * 2 * 5, "{oldest:?}");
}

#[test]
fn only_a_datagram_for_a_peer_counts_as_relayed() {
    assert!(is_relayed(&relayed(0)));
    let peer = "192.0.2.1:9".parse().unwrap();
    let attrs = [Attr::XorPeerAddress(peer), Attr::Data(vec![1])];
    let send = build(
        METHOD_SEND,
        CLASS_INDICATION,
        TransactionId::new(),
        &attrs,
        None,
        false,
    );
    assert!(is_relayed(&send.unwrap().raw));
    assert!(!is_relayed(&request()));
    assert!(!is_relayed(&[]));
}
