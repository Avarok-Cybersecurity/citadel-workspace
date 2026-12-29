use super::frame::*;

#[test]
fn a_tunnel_frame_round_trips() {
    let mut out = Vec::new();
    encode_tunnel(0xDEAD_BEEF, b"opaque", &mut out);
    assert_eq!(out.len(), TUNNEL_HEADER_LEN + 6);
    assert_eq!(
        classify(&out),
        Framed::Tunnel {
            tid: 0xDEAD_BEEF,
            payload: b"opaque",
            vpn: false
        }
    );
}

#[test]
fn udp_and_malformed_frames_are_told_apart() {
    assert_eq!(classify(&[CHANNEL_UDP, 9, 9]), Framed::Udp(&[9, 9]));
    assert_eq!(classify(&[]), Framed::Malformed);
    assert_eq!(
        classify(&[CHANNEL_TUNNEL, 0, 0, 0]),
        Framed::Malformed,
        "header cut short"
    );
    assert_eq!(
        classify(&[7, 1, 2, 3, 4, 5]),
        Framed::Malformed,
        "unknown channel"
    );
    assert_eq!(
        classify(&[CHANNEL_TUNNEL, 0, 0, 0, 1]),
        Framed::Tunnel {
            tid: 1,
            payload: &[],
            vpn: false
        }
    );
}

#[test]
fn rewriting_changes_only_the_tunnel_id() {
    let mut frame = Vec::new();
    encode_tunnel(1, b"payload", &mut frame);
    assert!(rewrite_tid(&mut frame, 77));
    assert_eq!(
        classify(&frame),
        Framed::Tunnel {
            tid: 77,
            payload: b"payload",
            vpn: false
        }
    );
    let mut udp = vec![CHANNEL_UDP, 1, 2, 3, 4, 5];
    assert!(!rewrite_tid(&mut udp, 77));
    assert_eq!(udp, [CHANNEL_UDP, 1, 2, 3, 4, 5]);
    let mut short = vec![CHANNEL_TUNNEL, 1];
    assert!(!rewrite_tid(&mut short, 77));
}

#[test]
fn the_inner_mtu_takes_the_smaller_leg_and_refuses_below_quic_minimum() {
    assert_eq!(inner_mtu(1252, 1400), Some(1247));
    assert_eq!(inner_mtu(1205, 1205), Some(1200));
    assert_eq!(inner_mtu(1204, 9000), None);
    assert_eq!(inner_mtu(3, 9000), None);
    assert_eq!(inner_mtu(70_000, 70_000), Some(u16::MAX));
}

#[test]
fn a_udp_datagram_is_its_payload_behind_the_udp_byte() {
    let framed = on_udp_channel(&[9, 8]);
    assert_eq!(framed, [CHANNEL_UDP, 9, 8]);
    assert_eq!(classify(&framed), Framed::Udp(&[9, 8]));
}
