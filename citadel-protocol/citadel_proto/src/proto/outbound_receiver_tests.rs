//! Tests of the turns a stream's writer gives its two queues (`proto::outbound_receiver`).
#![cfg(test)]

use crate::proto::outbound_primary::{windowed_primary_channel, OutboundPrimaryStreamReceiver};
use crate::proto::outbound_receiver::{Turns, BULK_TURN_BYTES, CONTROL_RUN_BYTES};
use crate::proto::outbound_sender::OutboundPacket;
use bytes::BytesMut;
use futures::StreamExt;
use std::time::Duration;

/// Test bound (PCND): far above every byte the tests below queue.
const ROOMY: usize = 64 * 1024 * 1024;
const MESSAGE_BYTES: usize = 1024;
const FILE_PACKET_BYTES: usize = 500;
/// Test bound (PCND): every packet is queued before the first read, so a read that waits this long
/// waits for a packet that will never come.
const READ_WITHIN: Duration = Duration::from_secs(5);

/// The next packet the writer takes, or `None` once nothing more will be taken.
async fn next(rx: &mut OutboundPrimaryStreamReceiver) -> Option<OutboundPacket> {
    citadel_io::tokio::time::timeout(READ_WITHIN, rx.0.next())
        .await
        .ok()
        .flatten()
}

fn file_payload() -> (BytesMut, bytes::Bytes) {
    (
        BytesMut::from(&b"hdr"[..]),
        bytes::Bytes::from(vec![0u8; FILE_PACKET_BYTES]),
    )
}

#[citadel_io::tokio::test]
async fn a_run_of_messages_does_not_starve_file_payload() {
    let (tx, mut rx) = windowed_primary_channel(ROOMY, ROOMY, None);
    let (header, payload) = file_payload();
    tx.send_file_payload(header, payload).unwrap();
    let messages = 2 * CONTROL_RUN_BYTES / MESSAGE_BYTES;
    for _ in 0..messages {
        tx.unbounded_send(BytesMut::from(&[7u8; MESSAGE_BYTES][..]))
            .unwrap();
    }
    let mut control_first = 0;
    loop {
        match next(&mut rx).await {
            Some(OutboundPacket::Split { .. }) => break,
            Some(OutboundPacket::Contiguous(packet)) => control_first += packet.len(),
            _ => panic!("file payload waited out the whole run of messages"),
        }
    }
    assert!(
        control_first >= CONTROL_RUN_BYTES,
        "file payload overtook a short run of messages ({control_first} bytes)"
    );
    assert!(
        control_first < messages * MESSAGE_BYTES,
        "file payload waited out the whole run of messages"
    );
}

#[citadel_io::tokio::test]
async fn a_message_waits_behind_at_most_one_turn_of_file_payload() {
    let (tx, mut rx) = windowed_primary_channel(ROOMY, ROOMY, None);
    for _ in 0..4 * BULK_TURN_BYTES / FILE_PACKET_BYTES {
        let (header, payload) = file_payload();
        tx.send_file_payload(header, payload).unwrap();
    }
    for _ in 0..2 * CONTROL_RUN_BYTES / MESSAGE_BYTES {
        tx.unbounded_send(BytesMut::from(&[7u8; MESSAGE_BYTES][..]))
            .unwrap();
    }
    let mut seen_file = false;
    let mut file_in_a_row = 0;
    loop {
        match next(&mut rx).await {
            Some(OutboundPacket::Split { .. }) => {
                seen_file = true;
                file_in_a_row += FILE_PACKET_BYTES;
            }
            Some(OutboundPacket::Contiguous(_)) if seen_file => break,
            Some(OutboundPacket::Contiguous(_)) => {}
            _ => panic!("no message was taken once file payload had been"),
        }
    }
    assert!(
        file_in_a_row <= BULK_TURN_BYTES + FILE_PACKET_BYTES,
        "messages waited behind {file_in_a_row} bytes of file payload"
    );
}

#[test]
fn a_turn_is_kept_until_file_payload_takes_it() {
    let mut turns = Turns::default();
    turns.took_control(CONTROL_RUN_BYTES - 1);
    assert!(
        !turns.bulk_due(),
        "a turn came before the run was long enough"
    );
    turns.took_control(1);
    assert!(turns.bulk_due());
    // A queue that polls empty may only be out of tokio's budget: the turn is not given up.
    turns.took_control(MESSAGE_BYTES);
    assert!(turns.bulk_due(), "a turn was lost to more control");
    turns.took_bulk(BULK_TURN_BYTES - 1);
    assert!(turns.bulk_due(), "a turn ended before its bytes");
    turns.took_bulk(1);
    assert!(!turns.bulk_due(), "a turn took more than its bytes");

    // Nor does a queue that polls empty end the run: only file payload being taken does.
    turns.took_control(CONTROL_RUN_BYTES - 1);
    turns.took_bulk(1);
    turns.took_control(1);
    assert!(
        !turns.bulk_due(),
        "a run went on after file payload was taken"
    );
}
