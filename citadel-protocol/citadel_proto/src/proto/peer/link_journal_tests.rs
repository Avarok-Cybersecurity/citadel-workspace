//! Tests of `link_journal`; its helpers are shared with the route-move tests.

use super::*;
use crate::proto::outbound_sender::{unbounded, OutboundPacket, UnboundedReceiver};

pub(crate) fn message(id: u8) -> JournaledMessage {
    JournaledMessage::new(BytesMut::from(&[id][..]), SecurityLevel::Standard)
}

/// Stands in for sealing: tags the plaintext so a test can see a re-send was sealed again.
pub(crate) fn tag(message: &JournaledMessage) -> Option<BytesMut> {
    let mut packet = message.plaintext.clone();
    packet.extend_from_slice(b"sealed");
    Some(packet)
}

pub(crate) fn first_bytes(rx: &mut UnboundedReceiver<OutboundPacket>) -> Vec<u8> {
    std::iter::from_fn(|| match rx.try_recv().ok()? {
        OutboundPacket::Contiguous(buf) => {
            assert!(buf.ends_with(b"sealed"), "a re-send must be sealed again");
            Some(buf[0])
        }
        other => panic!("unexpected {other:?}"),
    })
    .collect()
}

#[test]
fn only_unacknowledged_messages_are_resent_in_group_order() {
    let mut journal = LinkJournal::new(None);
    for id in [3u8, 1, 2, 4] {
        journal.record(id as u64, message(id));
    }
    journal.ack(2);
    let (tx, mut rx) = unbounded();
    let relay = OutboundPrimaryStreamSender::from(tx);
    assert_eq!(journal.drain_onto(&relay, tag), 3);
    assert_eq!(first_bytes(&mut rx), vec![1, 3, 4]);
    assert_eq!(
        journal.len(),
        0,
        "the relay is reliable; nothing stays journaled"
    );
}

#[test]
fn the_oldest_wait_is_the_longest_unacknowledged_one_and_ends_with_its_ack() {
    let mut journal = LinkJournal::new(None);
    assert_eq!(journal.oldest_wait(Instant::now()), None);
    journal.record(1, message(1));
    std::thread::sleep(Duration::from_millis(30));
    journal.record(2, message(2));
    let waited = journal.oldest_wait(Instant::now()).unwrap();
    assert!(waited >= Duration::from_millis(30), "{waited:?}");
    journal.ack(1);
    assert!(journal.oldest_wait(Instant::now()).unwrap() < Duration::from_millis(30));
    journal.ack(2);
    assert_eq!(journal.oldest_wait(Instant::now()), None);
}

#[test]
fn replaying_onto_another_direct_route_keeps_the_messages_journaled() {
    let mut journal = LinkJournal::new(None);
    journal.record(7, message(7));
    let (tx, mut rx) = unbounded();
    assert_eq!(
        journal.replay_onto(&OutboundPrimaryStreamSender::from(tx), tag),
        1
    );
    assert_eq!(first_bytes(&mut rx), vec![7]);
    assert_eq!(journal.len(), 1);
}

fn bounded(max_frames: usize, max_bytes: usize) -> LinkJournal {
    LinkJournal::new(Some(JournalPolicy {
        max_frames,
        max_bytes,
        ack_every: 1,
    }))
}

#[test]
fn a_full_journal_has_no_room_until_an_ack_and_an_empty_one_always_has() {
    let mut journal = bounded(2, 1024);
    journal.record(0, message(0));
    assert!(journal.has_room());
    journal.record(1, message(1));
    assert!(!journal.has_room(), "two of two frames kept");
    journal.ack(0);
    assert!(journal.has_room());
    let mut by_bytes = bounded(64, 1);
    assert!(
        by_bytes.has_room(),
        "an empty journal takes one larger than its byte bound"
    );
    by_bytes.record(0, message(0));
    assert!(!by_bytes.has_room(), "one byte of one kept");
    assert!(
        LinkJournal::new(None).has_room(),
        "a legacy node's journal is unbounded"
    );
}

#[citadel_io::tokio::test]
async fn a_send_waits_for_room_until_the_ack_that_frees_it() {
    let journal: SharedJournal = Arc::new(Mutex::new(bounded(1, 1024)));
    journal.lock().record(0, message(0));
    let waiting = citadel_io::tokio::spawn({
        let journal = journal.clone();
        async move { room(&journal).await }
    });
    citadel_io::tokio::time::sleep(Duration::from_millis(50)).await;
    assert!(!waiting.is_finished(), "a full journal let a send through");
    journal.lock().ack(0);
    citadel_io::tokio::time::timeout(Duration::from_secs(5), waiting)
        .await
        .expect("the ack did not free the send")
        .unwrap();
}

#[test]
fn a_count_from_a_resume_acknowledges_every_message_below_it() {
    let mut journal = bounded(64, 1024);
    for id in 0..5u8 {
        journal.record(id as u64, message(id));
    }
    assert_eq!(journal.ack_below(3), 3);
    let (tx, mut rx) = unbounded();
    assert_eq!(
        journal.replay_onto(&OutboundPrimaryStreamSender::from(tx), tag),
        2
    );
    assert_eq!(first_bytes(&mut rx), vec![3, 4]);
    assert_eq!(journal.ack_below(3), 0, "nothing below the count is left");
}
