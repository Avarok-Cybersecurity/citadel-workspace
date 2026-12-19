//! A skip that arrives before the message just below it.
//!
//! A peer file's header carries the group id it takes from the counter messages use, and the
//! header goes on the server relay while messages go on the direct path. So the header, and with
//! it the skip of its id, can arrive while the message just below that id is still on its way.
//! That message then arrived with nothing held behind it, was delivered, and the skipped id after
//! it was never stepped over: every later message waited for it, for the life of the connection.
//! Reproduced by a_file_on_the_relay_does_not_stall_messages_on_the_path (single-threaded, under
//! load: 6 of ~110 runs): "skipped {13}", next expected 13, ids 14.. held, rekeys timing out.

use super::OrderedChannel;
use citadel_io::tokio;

#[tokio::test]
async fn a_skip_ahead_of_the_message_below_it_is_stepped_over() {
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<u64>();
    let channel = OrderedChannel::new(tx);

    channel.on_packet_received(0, 0).unwrap();
    assert_eq!(rx.recv().await, Some(0));

    // The header taking id 2 overtakes message 1.
    channel.skip(2);
    channel.on_packet_received(1, 1).unwrap();
    assert_eq!(rx.try_recv().ok(), Some(1));

    channel.on_packet_received(3, 3).unwrap();
    assert_eq!(
        rx.try_recv().ok(),
        Some(3),
        "the message after the skipped id waited for it"
    );
}

#[tokio::test]
async fn skips_ahead_of_the_first_message_are_stepped_over() {
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<u64>();
    let channel = OrderedChannel::new(tx);

    channel.skip(1);
    channel.skip(2);
    channel.on_packet_received(0, 0).unwrap();
    assert_eq!(rx.try_recv().ok(), Some(0));
    channel.on_packet_received(3, 3).unwrap();
    assert_eq!(rx.try_recv().ok(), Some(3));
}
