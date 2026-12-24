//! How a client and its server agree, during the pre-connect, to carry the client-server datagram
//! channel on the datagrams of the WebTransport session the link itself runs on.
//!
//! A QUIC link needs no agreement: both ends hold the one QUIC connection. A WebTransport link
//! does, because the client's session may end at an edge that carries the stream on to a
//! WebSocket, where the server holds no session and so no datagrams. So each end says so, in the
//! sealed header's `algorithm` of a packet it sends anyway:
//!
//! 1. The server's SYN_ACK says [`TRANSPORT_DATAGRAMS`] when the client asked for UDP and the
//!    server's own end of the link has session datagrams.
//! 2. The client takes them only when offered and its own end has them too, skips the hole punch
//!    as QUIC does, and says [`TRANSPORT_DATAGRAMS`] in its SUCCESS.
//! 3. The server mirrors it only on that SUCCESS.
//!
//! A node from before ignores the value: an older client never says it back, so its server never
//! mirrors and punches as before; an older server never offers. No version gate is needed.
//!
//! Beside it, both ends say [`STREAM_CARRIAGE`] the same way: the server in its SYN_ACK whenever
//! the client asked for UDP, the client in its SUCCESS when offered. Agreed, a channel left with
//! no datagram transport by a heal rides the reliable stream until one returns
//! (`misc::udp_over_stream`). The values are bits; a client says TCP_ONLY alone.

use crate::proto::misc::udp_internal_interface::BrowserEngine;
use crate::proto::packet::packet_flags::payload_identifiers::do_preconnect::{
    STREAM_CARRIAGE, TCP_ONLY, TRANSPORT_DATAGRAMS,
};
use citadel_types::proto::UdpMode;

/// Whether a server offers its WebTransport session's datagrams whenever both ends have them:
/// the one switch to hold them while a browser's datagrams are still being measured. Off, every
/// WebTransport link punches, or falls back to the reliable path, as before.
pub(crate) const WT_DATAGRAMS_BY_DEFAULT: bool = true;

/// The browser engines whose WebTransport datagrams were measured to carry a full-size datagram
/// (plan 15 §15.5), beside the switch above: a client in any other browser takes none and keeps
/// the punch or the reliable path. Firefox joins once a measurement says it may.
#[cfg_attr(not(target_family = "wasm"), allow(dead_code))]
pub(crate) const WT_DATAGRAM_ENGINES: &[BrowserEngine] =
    &[BrowserEngine::Chromium, BrowserEngine::WebKit];

/// Every probe is this long: the datagram budget a browser is held to, so a path that answers
/// one carries every datagram the channel sends.
pub(crate) const PROBE_LEN: usize =
    crate::proto::misc::udp_internal_interface::BROWSER_DATAGRAM_BUDGET;
/// How long a client tries the probe, one every [`PROBE_INTERVAL`]: one lost probe (WebKit was
/// measured losing 3 in 1,000 in a session's first 200 ms) must not cost the datagrams.
pub(crate) const PROBE_DEADLINE: std::time::Duration = std::time::Duration::from_secs(1);
pub(crate) const PROBE_INTERVAL: std::time::Duration = std::time::Duration::from_millis(100);
/// The most a server keeps answering probes when no SUCCESS ends it.
pub(crate) const PROBE_ECHO_LIMIT: std::time::Duration = std::time::Duration::from_secs(10);
const PROBE_MAGIC: &[u8; 8] = b"cwt-prob";

/// A probe carrying `nonce`, padded to [`PROBE_LEN`].
pub(crate) fn probe(nonce: u64) -> Vec<u8> {
    let mut bytes = vec![0u8; PROBE_LEN];
    bytes[..8].copy_from_slice(PROBE_MAGIC);
    bytes[8..16].copy_from_slice(&nonce.to_be_bytes());
    bytes
}

/// Whether a datagram is a probe the server should send back as it came.
pub(crate) fn is_probe(datagram: &[u8]) -> bool {
    datagram.len() == PROBE_LEN && datagram.starts_with(PROBE_MAGIC)
}

/// What can carry a session's client-server datagram channel.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum C2sDatagramPath {
    /// The QUIC connection the link itself runs on.
    LinkQuic,
    /// The datagrams of the WebTransport session the link runs on, when both ends agreed.
    LinkWebTransport,
    /// A UDP socket punched beside the link; when it fails, the reliable path.
    HolePunch,
}

/// The order a client tries them in: the one policy for the client-server link. Every rung but
/// the punch is known before the punch starts, so a rung ranked below `HolePunch` is never taken.
/// A peer's direct path (QUIC or WebRTC datagrams) outranks every one of these: media takes the
/// client-server channel only on a call that crosses the server.
pub(crate) const C2S_DATAGRAM_ORDER: [C2sDatagramPath; 3] = [
    C2sDatagramPath::LinkQuic,
    C2sDatagramPath::LinkWebTransport,
    C2sDatagramPath::HolePunch,
];

/// The first rung of [`C2S_DATAGRAM_ORDER`] this end can take now; `HolePunch` when no rung of
/// the link's own is available before it.
pub(crate) fn carried_on_link(link_quic: bool, link_webtransport: bool) -> Option<C2sDatagramPath> {
    C2S_DATAGRAM_ORDER.into_iter().find(|path| match path {
        C2sDatagramPath::LinkQuic => link_quic,
        C2sDatagramPath::LinkWebTransport => link_webtransport,
        C2sDatagramPath::HolePunch => true,
    })
}

/// The server's SYN_ACK `algorithm`: whether it offers its session's datagrams, and that it
/// carries channel datagrams over the stream.
pub(crate) fn offer(udp_mode: UdpMode, server_has_session_datagrams: bool) -> u8 {
    if udp_mode != UdpMode::Enabled {
        return 0;
    }
    let datagrams = match WT_DATAGRAMS_BY_DEFAULT && server_has_session_datagrams {
        true => TRANSPORT_DATAGRAMS,
        false => 0,
    };
    datagrams | STREAM_CARRIAGE
}

/// The client: whether the server's SYN_ACK `algorithm` offered its session's datagrams.
pub(crate) fn offered(syn_ack_algorithm: u8) -> bool {
    syn_ack_algorithm & TRANSPORT_DATAGRAMS != 0
}

/// Either end: whether the other end's `algorithm` says it carries channel datagrams over the
/// stream. Never with TCP_ONLY: a client without a channel needs no carriage.
pub(crate) fn carries_on_stream(algorithm: u8) -> bool {
    algorithm != TCP_ONLY && algorithm & STREAM_CARRIAGE != 0
}

/// The client's SUCCESS `algorithm`: no channel, a channel the session's own datagrams carry,
/// or any other (a QUIC connection, or a punch still to run); with [`STREAM_CARRIAGE`] when the
/// server offered it.
pub(crate) fn success(has_udp: bool, on_session_datagrams: bool, on_stream: bool) -> u8 {
    if !has_udp {
        return TCP_ONLY;
    }
    let datagrams = match on_session_datagrams {
        true => TRANSPORT_DATAGRAMS,
        false => 0,
    };
    let stream = match on_stream {
        true => STREAM_CARRIAGE,
        false => 0,
    };
    datagrams | stream
}

/// The server: whether the client's SUCCESS `algorithm` took the session's datagrams.
pub(crate) fn taken(success_algorithm: u8) -> bool {
    success_algorithm != TCP_ONLY && success_algorithm & TRANSPORT_DATAGRAMS != 0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_server_offers_only_what_its_end_has_and_only_when_asked() {
        assert_eq!(
            offer(UdpMode::Enabled, true),
            TRANSPORT_DATAGRAMS | STREAM_CARRIAGE
        );
        assert_eq!(offer(UdpMode::Enabled, false), STREAM_CARRIAGE);
        assert_eq!(offer(UdpMode::Disabled, true), 0);
        assert!(offered(offer(UdpMode::Enabled, true)));
        assert!(!offered(offer(UdpMode::Enabled, false)));
    }

    #[test]
    fn the_link_ranks_its_own_quic_then_its_webtransport_session_then_the_punch() {
        use C2sDatagramPath::*;
        assert_eq!(C2S_DATAGRAM_ORDER, [LinkQuic, LinkWebTransport, HolePunch]);
        assert_eq!(carried_on_link(true, true), Some(LinkQuic));
        assert_eq!(carried_on_link(false, true), Some(LinkWebTransport));
        assert_eq!(carried_on_link(false, false), Some(HolePunch));
    }

    #[test]
    fn stream_carriage_is_agreed_only_with_a_channel() {
        let syn_ack = offer(UdpMode::Enabled, false);
        assert!(carries_on_stream(syn_ack));
        assert!(!offered(syn_ack));
        assert_eq!(
            offer(UdpMode::Disabled, true),
            0,
            "no UDP asked: nothing offered"
        );
        assert!(carries_on_stream(success(true, false, true)));
        assert!(!carries_on_stream(success(true, true, false)));
        assert!(taken(success(true, true, true)));
        assert_eq!(
            success(false, true, true),
            TCP_ONLY,
            "TCP_ONLY is said alone"
        );
        assert!(!carries_on_stream(TCP_ONLY));
        assert!(!carries_on_stream(0), "an older node says nothing");
    }

    #[test]
    fn a_probe_is_full_size_and_only_a_probe_is_echoed() {
        let probe = probe(7);
        assert_eq!(probe.len(), PROBE_LEN);
        assert!(is_probe(&probe));
        assert!(!is_probe(&probe[..PROBE_LEN - 1]));
        let mut sealed = probe.clone();
        sealed[0] ^= 1;
        assert!(
            !is_probe(&sealed),
            "a datagram without the magic is not echoed"
        );
    }

    #[test]
    fn firefox_is_held_until_measured() {
        assert!(WT_DATAGRAM_ENGINES.contains(&BrowserEngine::Chromium));
        assert!(WT_DATAGRAM_ENGINES.contains(&BrowserEngine::WebKit));
        assert!(!WT_DATAGRAM_ENGINES.contains(&BrowserEngine::Gecko));
    }

    #[test]
    fn an_older_servers_syn_ack_offers_nothing() {
        // An older server always wrote 0.
        assert!(!offered(0));
    }

    #[test]
    fn the_clients_success_names_what_carries_its_channel() {
        assert_eq!(success(false, false, false), TCP_ONLY);
        assert_eq!(success(false, true, false), TCP_ONLY);
        assert_eq!(success(true, true, false), TRANSPORT_DATAGRAMS);
        assert_eq!(success(true, false, false), 0);
        assert!(taken(success(true, true, false)));
        assert!(!taken(success(true, false, true)));
        assert!(!taken(success(false, true, true)));
    }

    #[test]
    fn the_new_value_is_not_read_as_tcp_only_by_an_older_server() {
        assert_ne!(TRANSPORT_DATAGRAMS, TCP_ONLY);
        assert_ne!(TRANSPORT_DATAGRAMS, 0);
    }
}
