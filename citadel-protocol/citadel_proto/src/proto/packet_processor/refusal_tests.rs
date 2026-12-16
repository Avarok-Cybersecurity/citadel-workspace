//! A refused message ends its connection at the hole; a duplicate message ends a C2S connection,
//! and is ignored on a P2P one (`DirectJournal`). Real sealing (`seal_order_tests::send_message`),
//! real validation and a real ordered channel; the packets reach the receiver in the order each
//! test names.

use super::{failure_of, judge, Verdict};
use crate::constants::HDP_HEADER_BYTE_LEN;
use crate::proto::outbound_sender::{unbounded, OutboundPacket, OutboundPrimaryStreamSender};
use crate::proto::packet::HdpHeader;
use crate::proto::seal_order_tests::send_message;
use crate::proto::state_container::P2PDisconnectReason;
use crate::proto::udp_packet_tests::connected_pair;
use crate::proto::validation::aead::validate_or_refusal;
use bytes::BytesMut;
use citadel_crypt::ordered_channel::OrderedChannel;
use citadel_crypt::ratchets::stacked::StackedRatchet;
use citadel_io::tokio::sync::mpsc;
use citadel_link::{DisconnectReason, IntegrityFailure};
use citadel_pqcrypto::replay_attack_container::HISTORY_LEN;
use citadel_types::crypto::SecurityLevel;

const LEVEL: SecurityLevel = SecurityLevel::Standard;
/// The message held back past the anti-replay window.
const HOLE: u64 = 57;
const C2S: Option<(u64, u64)> = None;
const P2P: Option<(u64, u64)> = Some((2, 1));

/// One packet per message group, sealed in `order`.
fn sealed(sender: &StackedRatchet, order: impl IntoIterator<Item = u64>) -> Vec<BytesMut> {
    let (tx, mut rx) = unbounded();
    let stream = OutboundPrimaryStreamSender::from(tx);
    for group in order {
        send_message(&stream, sender, group);
    }
    std::iter::from_fn(|| rx.try_recv().ok())
        .map(|packet| match packet {
            OutboundPacket::Contiguous(packet) => packet,
            _ => panic!("a message's group header is one contiguous packet"),
        })
        .collect()
}

/// The receiving end of one connection, as `primary_group_packet` handles a group packet.
struct Receiving {
    ratchet: StackedRatchet,
    proxy_cid_info: Option<(u64, u64)>,
    channel: OrderedChannel<u64>,
    delivered: mpsc::UnboundedReceiver<u64>,
}

impl Receiving {
    fn new(ratchet: StackedRatchet, proxy_cid_info: Option<(u64, u64)>) -> Self {
        let (sink, delivered) = mpsc::unbounded_channel();
        Self {
            ratchet,
            proxy_cid_info,
            channel: OrderedChannel::new(sink),
            delivered,
        }
    }

    /// Takes `packets` in order until one ends the connection; returns that verdict and how many
    /// packets were taken, and every refusal judged a duplicate along the way.
    fn take(&self, packets: Vec<BytesMut>) -> (Option<(Verdict, usize)>, Vec<Verdict>) {
        let mut ignored = Vec::new();
        for (taken, mut packet) in packets.into_iter().enumerate() {
            let header = packet.split_to(HDP_HEADER_BYTE_LEN);
            let parsed = zerocopy::Ref::<_, HdpHeader>::new(&header[..]).unwrap();
            let group = parsed.group.get();
            let failure = match validate_or_refusal(&self.ratchet, &header, packet) {
                Ok(_) if !self.channel.has_arrived(group) => {
                    self.channel.on_packet_received(group, group).unwrap();
                    continue;
                }
                Ok(_) => IntegrityFailure::DuplicateGroup { group_id: group },
                Err(err) => failure_of(&err),
            };
            let has_arrived = |g| self.channel.has_arrived(g);
            match judge(failure, &parsed, self.proxy_cid_info, has_arrived) {
                Verdict::End(failure) => {
                    return (Some((Verdict::End(failure), taken + 1)), ignored)
                }
                duplicate => ignored.push(duplicate),
            }
        }
        (None, ignored)
    }

    fn delivered(&mut self) -> Vec<u64> {
        std::iter::from_fn(|| self.delivered.try_recv().ok()).collect()
    }
}

/// The production failure: a message sealed, then overtaken by more than the window. It is
/// refused as a replay, and the connection ends at it; nothing after the hole was delivered.
#[test]
fn a_message_refused_past_the_window_ends_the_connection_at_the_hole() {
    let (sender, receiver) = connected_pair(LEVEL);
    let after = HOLE + 1..=HOLE + 1 + HISTORY_LEN;
    let mut packets = sealed(&sender, (0..=HOLE).chain(after.clone()));
    let held = packets.remove(HOLE as usize);
    packets.push(held);
    let sent = packets.len();
    packets.extend(sealed(&sender, after.end() + 1..after.end() + 4));

    let mut receiving = Receiving::new(receiver, P2P);
    let (ended, ignored) = receiving.take(packets);

    // One packet id per message, from 0: the window's highest is the last one sent before the
    // held message, `HISTORY_LEN` above the floor.
    let refused = IntegrityFailure::Replay {
        packet_id: HOLE,
        lowest_accepted: *after.end() + 1 - HISTORY_LEN,
    };
    assert_eq!(
        ended,
        Some((Verdict::End(refused), sent)),
        "the connection ends at the held message, refused as a replay"
    );
    assert!(ignored.is_empty(), "nothing was a duplicate: {ignored:?}");
    assert_eq!(receiving.delivered(), (0..HOLE).collect::<Vec<_>>());
}

/// A direct↔relay switch: the copy re-sent on the new route arrives, then the original, still on
/// the old route, after the window moved past it. `last` is the last group sent.
fn late_original_after_its_copy(proxy_cid_info: Option<(u64, u64)>) -> (Receiving, u64) {
    let (sender, receiver) = connected_pair(LEVEL);
    let last = HOLE + 1 + HISTORY_LEN;
    let mut packets = sealed(
        &sender,
        std::iter::once(HOLE).chain((0..HOLE).chain(HOLE..=last)),
    );
    let original = packets.remove(0);
    packets.push(original);
    let receiving = Receiving::new(receiver, proxy_cid_info);
    let (ended, ignored) = receiving.take(packets);
    match proxy_cid_info {
        P2P => {
            assert_eq!(ended, None, "a P2P duplicate does not end the connection");
            assert_eq!(ignored, vec![Verdict::PathSwitchDuplicate]);
        }
        _ => assert!(
            matches!(
                ended,
                Some((Verdict::End(IntegrityFailure::Replay { .. }), _))
            ),
            "over C2S nothing resends, so the late original is a hole: {ended:?}"
        ),
    }
    (receiving, last)
}

#[test]
fn a_refused_late_original_of_a_delivered_p2p_message_is_ignored() {
    let (mut receiving, last) = late_original_after_its_copy(P2P);
    assert_eq!(receiving.delivered(), (0..=last).collect::<Vec<_>>());
}

#[test]
fn a_refused_late_original_over_c2s_ends_the_connection() {
    late_original_after_its_copy(C2S);
}

/// A message group sent twice, each copy sealed afresh: a protocol error over C2S, where nothing
/// resends; the path-switch duplicate on P2P, ignored.
#[test]
fn a_duplicate_group_ends_a_c2s_connection_and_is_ignored_on_p2p() {
    for proxy_cid_info in [C2S, P2P] {
        let (sender, receiver) = connected_pair(LEVEL);
        let packets = sealed(&sender, (0..=HOLE).chain([HOLE, HOLE + 1]));
        let mut receiving = Receiving::new(receiver, proxy_cid_info);
        let (ended, ignored) = receiving.take(packets);
        if proxy_cid_info == C2S {
            let duplicate = IntegrityFailure::DuplicateGroup { group_id: HOLE };
            assert_eq!(ended, Some((Verdict::End(duplicate), HOLE as usize + 2)));
            assert_eq!(receiving.delivered(), (0..=HOLE).collect::<Vec<_>>());
        } else {
            assert_eq!((ended, ignored), (None, vec![Verdict::PathSwitchDuplicate]));
            assert_eq!(receiving.delivered(), (0..=HOLE + 1).collect::<Vec<_>>());
        }
    }
}

/// A message that does not authenticate is a hole too.
#[test]
fn an_undecryptable_message_ends_the_connection() {
    let (sender, receiver) = connected_pair(LEVEL);
    let mut packets = sealed(&sender, 0..=HOLE + 3);
    let tampered = &mut packets[HOLE as usize];
    let last = tampered.len() - 1;
    tampered[last - 20] ^= 0x01;

    let mut receiving = Receiving::new(receiver, C2S);
    let (ended, _) = receiving.take(packets);

    assert_eq!(
        ended,
        Some((
            Verdict::End(IntegrityFailure::Undecryptable),
            HOLE as usize + 1
        ))
    );
    assert_eq!(receiving.delivered(), (0..HOLE).collect::<Vec<_>>());
}

/// The reason this side's application is told for each way a P2P connection ends.
#[test]
fn only_an_integrity_failure_is_reported_with_a_reason() {
    let failure = IntegrityFailure::Undecryptable;
    assert_eq!(
        P2PDisconnectReason::Integrity(failure).reported(),
        Some(DisconnectReason::Integrity(failure))
    );
    for other in [
        P2PDisconnectReason::StreamEnded,
        P2PDisconnectReason::ExplicitDisconnect,
        P2PDisconnectReason::SessionShutdown,
    ] {
        assert_eq!(other.reported(), None, "{other:?}");
    }
}
