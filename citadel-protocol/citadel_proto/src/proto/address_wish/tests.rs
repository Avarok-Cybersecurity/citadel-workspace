//! What the hold keeps back and lets go, what a server is asked, and what "none given" is to the
//! end that reads it. Between real nodes: `citadel_sdk/tests/it/a_member_hides_its_address.rs`.

use super::hold::SignalHold;
use super::*;
use crate::proto::outbound_primary::OutboundPrimaryStreamSender;
use crate::proto::outbound_sender::OutboundPacket;
use crate::proto::packet::HdpHeader;
use crate::proto::packet_processor::includes::packet_flags;
use crate::proto::remote::Ticket;
use bytes::BytesMut;
use citadel_pqcrypto::replay_attack_container::{
    AntiReplayAttackContainer as Replays, HISTORY_LEN,
};
use citadel_wire::direct_verdict::DirectVerdict;
use embedded_semver::prelude::*;
use zerocopy::AsBytes;

fn packet(primary: u8, aux: u8, mark: u8) -> BytesMut {
    let mut header = [0u8; crate::constants::HDP_HEADER_BYTE_LEN];
    let mut read = zerocopy::Ref::<_, HdpHeader>::new(&mut header[..]).unwrap();
    read.cmd_primary = primary;
    read.cmd_aux = aux;
    let mut packet = BytesMut::from(read.as_bytes());
    packet.extend_from_slice(&[mark]);
    packet
}

fn signal(mark: u8) -> BytesMut {
    use packet_flags::cmd::{aux, primary};
    packet(primary::PEER_CMD, aux::peer_cmd::SIGNAL, mark)
}

fn message(mark: u8) -> BytesMut {
    packet(packet_flags::cmd::primary::GROUP_PACKET, 0, mark)
}

#[test]
fn signals_wait_for_their_answer_in_order_and_nothing_else_waits() {
    let hold = SignalHold::default();
    assert!(hold.pass(signal(0)).is_some());
    hold.begin(Ticket(1));
    assert!(hold.pass(signal(1)).is_none());
    assert!(hold.pass(message(2)).is_some());
    // Asked again: what waits goes on waiting, for the later answer.
    hold.begin(Ticket(2));
    assert!(hold.pass(signal(3)).is_none());
    let mut left = Vec::new();
    assert!(!hold.end(Ticket(1), |packet| left.push(packet)));
    assert!(left.is_empty());
    assert!(hold.end(Ticket(2), |packet| left.push(packet)));
    let marks: Vec<u8> = left.iter().map(|packet| *packet.last().unwrap()).collect();
    assert_eq!(marks, [1, 3]);
    assert!(hold.pass(signal(4)).is_some());
}

/// A file goes out while the answer takes its time. Control: have nothing count in
/// `SignalHold::overtaken` and the server's window has moved past the signals when they arrive.
#[test]
fn what_overtakes_a_waiting_signal_never_puts_it_past_the_servers_window() {
    let (tx, mut rx) = crate::proto::outbound_sender::unbounded();
    let stream = OutboundPrimaryStreamSender::from(tx);
    let (sealer, server) = (Replays::default(), Replays::default());
    let sealed = |mut packet: BytesMut| {
        packet.extend_from_slice(&sealer.get_next_pid().to_be_bytes());
        packet
    };
    let arrives = |packet: &[u8]| {
        let (_, pid) = packet.split_last_chunk().unwrap();
        server.on_pid_received(u64::from_be_bytes(*pid))
    };
    stream.hold_signals(Ticket(1));
    stream.unbounded_send(sealed(signal(1))).unwrap();
    stream.unbounded_send(sealed(signal(2))).unwrap();
    for _ in 0..HISTORY_LEN + 10 {
        let payload = sealed(BytesMut::new()).freeze();
        stream.send_file_payload(message(0), payload).unwrap();
    }
    stream.unbounded_send(sealed(signal(3))).unwrap();
    assert!(stream.end_signal_hold(Ticket(1)), "still awaited");

    let mut signals = 0;
    while let Ok(packet) = rx.try_recv() {
        match packet {
            OutboundPacket::Contiguous(packet) => {
                assert!(arrives(&packet), "a signal is refused as too old");
                signals += 1;
            }
            OutboundPacket::Split { payload, .. } => assert!(arrives(&payload)),
            _ => unreachable!("nothing else was sent"),
        }
    }
    assert_eq!(signals, 3);
}

#[test]
fn a_server_before_the_gate_is_not_asked() {
    let version = |(major, minor, patch): (u8, u8, u8)| {
        Semver::new(major as _, minor as _, patch as _)
            .to_u32()
            .ok()
    };
    let (major, minor, patch) = ADDRESS_WISH_SINCE;
    assert!(server_answers(version(ADDRESS_WISH_SINCE)));
    assert!(!server_answers(version((major, minor, patch - 1))));
    assert!(!server_answers(None));
}

/// A pair in which one end gives none still tries a direct route when the other end's NAT allows
/// one, and goes to a relay when nothing is known of either.
#[test]
fn none_given_names_no_address_and_leaves_the_pair_its_routes() {
    let (addr, nat) = none_given();
    assert!(addr.ip().is_unspecified() && addr.port() == 0);
    assert!(nat.ip_addr_info().is_none() && !nat.is_ipv6_enabled);
    assert_eq!(as_given(addr), "none given");
    assert!(!DirectVerdict::of(&NatType::offline(), &nat).direct_impossible());
    assert!(DirectVerdict::of(&nat, &nat).direct_impossible());
}
