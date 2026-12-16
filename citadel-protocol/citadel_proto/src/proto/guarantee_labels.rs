//! What each carrier and the session guarantee today, one `guarantees!` line per type
//! (`citadel_types::guarantees`). A label is a promise: each claims only what the type gives now,
//! and the reasons for what is withheld are beside it.
//!
//! Transport crypto (TLS, QUIC, DTLS) claims no security marker: certificate checks are off on
//! most paths and the session runs its own AEAD inside. It counts only as [`Checksum`]: a
//! corrupted record or packet is detected and dropped.
//!
//! [`Checksum`]: citadel_types::guarantees::Checksum

use crate::proto::peer::channel::{PeerChannel, UdpChannel};
use citadel_crypt::ratchets::Ratchet;
use citadel_crypt::toolset::MAX_RATCHETS_IN_MEMORY;
use citadel_pqcrypto::replay_attack_container::HISTORY_LEN;
use citadel_types::guarantees;

// ---- The session, as applications hold it ---------------------------------------------------------
//
// Not `Reliable`: a genuine frame the anti-replay window refuses is dropped without a reply and
// the session carries on, so loss can be silent (fix/refused-packet-ends-session makes such a
// refusal end the session with its reason, which is `Reliable<Connection>`). Ordered: the
// ordered channel delivers group ids in order and waits on a gap rather than skip it. The C2S
// link journal and the P2P direct journal keep the sequence across carrier swaps, but neither is
// a typed lift yet, so nothing here claims `Process` scope.
// Not `PqPeerAuthenticated`: only a P2P key exchange is signed with the peer's identity key, and
// only when that account has one; a C2S session authenticates by password. Not `NonRepudiable`:
// no identity key signs any message (see `citadel_types::guarantees::SigningMode`).
// `ForwardSecret` keeps `MAX_RATCHETS_IN_MEMORY` key versions; the static auxiliary ratchet
// (version 0, used for the connect handshake) never rotates.
guarantees! {
    PeerChannel<R> where [R: Ratchet] => Checksum, Framed, Ordered, AtMostOnce, Confidential,
        Authenticated, ReplayProtected(WINDOW = HISTORY_LEN),
        ForwardSecret(RETAINED_EPOCHS = MAX_RATCHETS_IN_MEMORY as u32), PostQuantum;
    // Datagrams: unordered, no retransmit; the same window and keys as the stream.
    UdpChannel<R> where [R: Ratchet] => Checksum, Framed, AtMostOnce, Confidential, Authenticated,
        ReplayProtected(WINDOW = HISTORY_LEN),
        ForwardSecret(RETAINED_EPOCHS = MAX_RATCHETS_IN_MEMORY as u32), PostQuantum;
}

// ---- Native carriers ------------------------------------------------------------------------------
//
// Byte streams: ordered, reliable (everything arrives or the stream ends with an error), never
// duplicated, and checked (TCP's checksum, the TLS record MAC, QUIC's AEAD, SCTP's CRC32c). None
// is `Framed`: a write may take part of a buffer, so frames come from the length prefix and the
// whole-write loops above (`frame_sink`).
#[cfg(not(target_family = "wasm"))]
mod native {
    use crate::proto::misc::native_rtc_stream::RtcByteStream;
    use crate::proto::misc::native_websocket::WebSocketByteStream;
    use crate::proto::misc::native_webtransport::WebTransportByteStream;
    use crate::proto::misc::net::GenericNetworkStream;
    use crate::proto::misc::udp_internal_interface::{
        QuicUdpSocketConnector, RawUdpSocketConnector, RtcDatagrams, UdpSplittableTypes,
    };
    use citadel_types::guarantees;

    guarantees! {
        // TCP, TLS, a QUIC stream pair, WebSocket, WebTransport.
        GenericNetworkStream => Checksum, Ordered, Reliable, AtMostOnce;
        WebSocketByteStream => Checksum, Ordered, Reliable, AtMostOnce;
        WebTransportByteStream => Checksum, Ordered, Reliable, AtMostOnce;
        // An ordered, reliable WebRTC channel; a write may take only `RELIABLE_MESSAGE_LEN`.
        RtcByteStream => Checksum, Ordered, Reliable, AtMostOnce;

        // Hole-punched UDP. Not `Checksum`: on IPv4 the UDP checksum is optional (zero is
        // accepted) and we never set or verify it; the session's AEAD covers every payload.
        RawUdpSocketConnector => Framed;
        // QUIC datagrams: AEAD-checked, and QUIC discards a duplicate packet; never resent.
        QuicUdpSocketConnector => Checksum, Framed, AtMostOnce;
        // The unordered, zero-retransmit WebRTC channel: SCTP's CRC32c, duplicate TSNs dropped.
        RtcDatagrams => Checksum, Framed, AtMostOnce;
        // Whichever of the three is chosen at runtime: what all three give.
        UdpSplittableTypes => Framed;
    }
}

// ---- Browser carriers -----------------------------------------------------------------------------
#[cfg(target_family = "wasm")]
mod wasm {
    use crate::proto::misc::udp_internal_interface::{
        UdpSplittableTypes, WebRtcDataChannelConnector,
    };
    use crate::proto::misc::wasm_stream::WasmStream;
    use crate::proto::misc::wasm_stream_dc::WasmDataChannelStream;
    use crate::proto::misc::wasm_stream_wt::WasmWebTransportStream;
    use citadel_types::guarantees;

    guarantees! {
        // WebSocket, an ordered reliable DataChannel, or WebTransport: byte streams, as natively.
        WasmStream => Checksum, Ordered, Reliable, AtMostOnce;
        WasmDataChannelStream => Checksum, Ordered, Reliable, AtMostOnce;
        WasmWebTransportStream => Checksum, Ordered, Reliable, AtMostOnce;
        // The unordered, zero-retransmit DataChannel.
        WebRtcDataChannelConnector => Checksum, Framed, AtMostOnce;
        UdpSplittableTypes => Checksum, Framed, AtMostOnce;
    }
}
