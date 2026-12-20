//! The volunteer's outer framing (VOLUNTEER-RELAY.md §2.4). Once both ends of a direct link are
//! at or above `PEER_RELAY_SINCE`, every datagram on it starts with one channel byte: today's
//! datagrams behind [`CHANNEL_UDP`], tunnelled ones behind [`CHANNEL_TUNNEL`] with a tunnel id.
//! A channel byte, rather than a tag value picked to differ from a Citadel packet's first byte,
//! because header obfuscation makes that first byte any value at all.
//!
//! The same frames ride a QUIC DATAGRAM (native legs) or an unordered, zero-retransmit WebRTC
//! data channel message (a browser's legs): the forwarder never looks past the tunnel id.

/// The channel of the link's own UDP traffic.
pub const CHANNEL_UDP: u8 = 0;
/// The channel of a tunnelled datagram, version 1: `[CHANNEL_TUNNEL][tid: u32 BE][payload]`.
pub const CHANNEL_TUNNEL: u8 = 1;
/// The bytes a tunnel frame adds in front of its payload.
pub const TUNNEL_HEADER_LEN: usize = 5;
/// QUIC's smallest datagram (RFC 9000 §14): an inner connection needs at least this much.
pub const QUIC_MIN_DATAGRAM: usize = 1200;

/// What a framed datagram is.
#[derive(Debug, PartialEq, Eq)]
pub enum Framed<'a> {
    Udp(&'a [u8]),
    Tunnel {
        tid: u32,
        payload: &'a [u8],
    },
    /// An unknown channel, or a tunnel frame too short for its header: dropped.
    Malformed,
}

/// Reads one framed datagram without copying it.
pub fn classify(datagram: &[u8]) -> Framed<'_> {
    match datagram.split_first() {
        Some((&CHANNEL_UDP, rest)) => Framed::Udp(rest),
        Some((&CHANNEL_TUNNEL, _)) if datagram.len() >= TUNNEL_HEADER_LEN => Framed::Tunnel {
            tid: u32::from_be_bytes(datagram[1..5].try_into().expect("four bytes")),
            payload: &datagram[TUNNEL_HEADER_LEN..],
        },
        _ => Framed::Malformed,
    }
}

/// `payload` behind the UDP channel byte: the link's own datagram, framed.
pub fn on_udp_channel(payload: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(1 + payload.len());
    out.push(CHANNEL_UDP);
    out.extend_from_slice(payload);
    out
}

/// Writes the tunnel header for `tid` in front of `payload` into `out`.
pub fn encode_tunnel(tid: u32, payload: &[u8], out: &mut Vec<u8>) {
    out.reserve(TUNNEL_HEADER_LEN + payload.len());
    out.push(CHANNEL_TUNNEL);
    out.extend_from_slice(&tid.to_be_bytes());
    out.extend_from_slice(payload);
}

/// Puts `tid` in place of a tunnel frame's own: the forwarder's whole job on a datagram, with no
/// copy and no allocation. False, and nothing changed, when `frame` is not a tunnel frame.
pub fn rewrite_tid(frame: &mut [u8], tid: u32) -> bool {
    if frame.len() < TUNNEL_HEADER_LEN || frame[0] != CHANNEL_TUNNEL {
        return false;
    }
    frame[1..5].copy_from_slice(&tid.to_be_bytes());
    true
}

/// The inner connection's fixed MTU through a forwarder whose two legs take `leg_a` and `leg_c`
/// bytes a datagram: the smaller, less the tunnel header. `None` when that is under QUIC's
/// minimum, and the tunnel is refused (§2.1).
pub fn inner_mtu(leg_a: usize, leg_c: usize) -> Option<u16> {
    let mtu = leg_a.min(leg_c).checked_sub(TUNNEL_HEADER_LEN)?;
    (mtu >= QUIC_MIN_DATAGRAM).then(|| mtu.min(u16::MAX as usize) as u16)
}
