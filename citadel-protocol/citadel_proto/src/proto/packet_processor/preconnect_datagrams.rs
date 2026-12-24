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

use crate::proto::packet::packet_flags::payload_identifiers::do_preconnect::{
    TCP_ONLY, TRANSPORT_DATAGRAMS,
};
use citadel_types::proto::UdpMode;

/// Whether a server offers its WebTransport session's datagrams whenever both ends have them:
/// the one switch to hold them while a browser's datagrams are still being measured. Off, every
/// WebTransport link punches, or falls back to the reliable path, as before.
pub(crate) const WT_DATAGRAMS_BY_DEFAULT: bool = true;

/// The server's SYN_ACK `algorithm`: whether it offers its session's datagrams.
pub(crate) fn offer(udp_mode: UdpMode, server_has_session_datagrams: bool) -> u8 {
    let wanted = WT_DATAGRAMS_BY_DEFAULT && udp_mode == UdpMode::Enabled;
    match wanted && server_has_session_datagrams {
        true => TRANSPORT_DATAGRAMS,
        false => 0,
    }
}

/// The client: whether the server's SYN_ACK `algorithm` offered its session's datagrams.
pub(crate) fn offered(syn_ack_algorithm: u8) -> bool {
    syn_ack_algorithm == TRANSPORT_DATAGRAMS
}

/// The client's SUCCESS `algorithm`: no channel, a channel the session's own datagrams carry,
/// or any other (a QUIC connection, or a punch still to run).
pub(crate) fn success(has_udp: bool, on_session_datagrams: bool) -> u8 {
    match (has_udp, on_session_datagrams) {
        (false, _) => TCP_ONLY,
        (true, true) => TRANSPORT_DATAGRAMS,
        (true, false) => 0,
    }
}

/// The server: whether the client's SUCCESS `algorithm` took the session's datagrams.
pub(crate) fn taken(success_algorithm: u8) -> bool {
    success_algorithm == TRANSPORT_DATAGRAMS
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_server_offers_only_what_its_end_has_and_only_when_asked() {
        assert_eq!(offer(UdpMode::Enabled, true), TRANSPORT_DATAGRAMS);
        assert_eq!(offer(UdpMode::Enabled, false), 0);
        assert_eq!(offer(UdpMode::Disabled, true), 0);
        assert!(offered(offer(UdpMode::Enabled, true)));
        assert!(!offered(offer(UdpMode::Enabled, false)));
    }

    #[test]
    fn an_older_servers_syn_ack_offers_nothing() {
        // An older server always wrote 0.
        assert!(!offered(0));
    }

    #[test]
    fn the_clients_success_names_what_carries_its_channel() {
        assert_eq!(success(false, false), TCP_ONLY);
        assert_eq!(success(false, true), TCP_ONLY);
        assert_eq!(success(true, true), TRANSPORT_DATAGRAMS);
        assert_eq!(success(true, false), 0);
        assert!(taken(success(true, true)));
        assert!(!taken(success(true, false)));
        assert!(!taken(success(false, true)));
    }

    #[test]
    fn the_new_value_is_not_read_as_tcp_only_by_an_older_server() {
        assert_ne!(TRANSPORT_DATAGRAMS, TCP_ONLY);
        assert_ne!(TRANSPORT_DATAGRAMS, 0);
    }
}
