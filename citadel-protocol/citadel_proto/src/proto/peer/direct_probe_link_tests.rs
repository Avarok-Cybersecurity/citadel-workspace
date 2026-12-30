//! A probe is accepted only from the peer session, intact, and only once.

use super::*;
use crate::constants::HDP_HEADER_BYTE_LEN;
use crate::proto::udp_packet_tests::connected_pair;
use crate::proto::validation::aead::validate_custom;

const LEVEL: SecurityLevel = SecurityLevel::Standard;

/// The aux command and nonce `receiver` reads from `packet`, if it accepts it.
fn accept(receiver: &impl Ratchet, mut packet: BytesMut) -> Option<(u8, u64)> {
    let header = packet.split_to(HDP_HEADER_BYTE_LEN);
    let (header, body) = validate_custom(receiver, &header, packet)?;
    let nonce = u64::from_be_bytes(body.as_ref().try_into().ok()?);
    Some((header.cmd_aux, nonce))
}

#[test]
fn the_peer_reads_a_probe_and_its_answer_with_the_nonce_intact() {
    let (alice, bob) = connected_pair(LEVEL);
    let probe = seal(&alice, false, &0xfeed_beefu64.to_be_bytes(), LEVEL, 9).unwrap();
    assert_eq!(accept(&bob, probe), Some((path_probe::PROBE, 0xfeed_beef)));
    let answer = seal(&bob, true, &0xfeed_beefu64.to_be_bytes(), LEVEL, 5).unwrap();
    assert_eq!(
        accept(&alice, answer),
        Some((path_probe::PROBE_ACK, 0xfeed_beef))
    );
}

#[test]
fn a_tampered_or_replayed_probe_is_refused() {
    let (alice, bob) = connected_pair(LEVEL);
    let probe = seal(&alice, true, &42u64.to_be_bytes(), LEVEL, 9).unwrap();
    let mut forged = probe.clone();
    let last = forged.len() - 1;
    forged[last] ^= 1;
    assert_eq!(accept(&bob, forged), None, "a flipped bit fails the seal");

    let mut rewritten = probe.clone();
    rewritten[HDP_HEADER_BYTE_LEN] ^= 1;
    assert_eq!(accept(&bob, rewritten), None, "the nonce cannot be changed");

    assert!(accept(&bob, probe.clone()).is_some());
    assert_eq!(accept(&bob, probe), None, "a copy is refused as a replay");
}

#[test]
fn a_probe_sealed_by_another_session_is_refused() {
    let (alice, _bob) = connected_pair(LEVEL);
    let (_carol, dave) = connected_pair(LEVEL);
    let probe = seal(&alice, true, &7u64.to_be_bytes(), LEVEL, 9).unwrap();
    assert_eq!(accept(&dave, probe), None);
}

#[test]
fn only_the_probe_commands_are_probes() {
    assert!(is_probe(path_probe::PROBE) && is_probe(path_probe::PROBE_ACK));
    assert!(!is_probe(
        crate::proto::packet::packet_flags::cmd::aux::udp::HOLE_PUNCH
    ));
}

/// A link on the route whose ends see `local` and `remote`.
fn link(route_id: u64, local: [u8; 32], remote: [u8; 32]) -> DirectProbeLink {
    use citadel_wire::udp_traversal::webrtc_types::Fingerprints;
    let (stream, _) = crate::proto::outbound_sender::budgeted_primary_channel(1_000, None);
    let (answers, _) = citadel_io::tokio::sync::mpsc::unbounded_channel();
    DirectProbeLink {
        route_id,
        stream,
        answers,
        security_level: LEVEL,
        proof: RouteProof {
            peer: crate::proto::peer::webrtc_path::proof::PeerProof::Certificates,
            certificates: Fingerprints { local, remote },
        },
        restart: None,
    }
}

#[test]
fn a_probe_is_taken_by_the_route_it_crossed_and_by_no_other() {
    let (direct, relayed) = ([0xd1; 32], [0x7e; 32]);
    let links = [link(1, direct, [0xd2; 32]), link(2, relayed, [0x7f; 32])];
    let from_peer = |local: [u8; 32], remote: [u8; 32], nonce| {
        let mut payload = u64::to_be_bytes(nonce).to_vec();
        payload.extend(local);
        payload.extend(remote);
        payload
    };
    let over_relay = from_peer([0x7f; 32], relayed, 9);
    let (taken, nonce) = crossed(&links, |proof| proof.probe(&over_relay)).unwrap();
    assert_eq!((taken.route_id, nonce), (2, 9));
    let over_direct = from_peer([0xd2; 32], direct, 4);
    let (taken, _) = crossed(&links, |proof| proof.answer(&over_direct)).unwrap();
    assert_eq!(taken.route_id, 1);
    let elsewhere = from_peer([0x55; 32], direct, 4);
    assert_eq!(
        crossed(&links, |proof| proof.probe(&elsewhere)).err(),
        Some(Refused::CertificatesDiffer)
    );
}
