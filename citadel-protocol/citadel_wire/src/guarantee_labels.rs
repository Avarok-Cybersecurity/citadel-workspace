//! What this crate's carriers guarantee (`citadel_types::guarantees`): one line per type, claiming
//! only what it gives today.

use crate::udp_traversal::turn_relay::TurnRelaySocket;
use crate::udp_traversal::webrtc::RtcChannel;
use citadel_types::guarantees;

guarantees! {
    // A TURN allocation as QUIC's UDP socket: ChannelData datagrams relayed whole. Not
    // `Checksum`: over UDP only the IPv4 checksum covers them, which we neither set nor verify
    // (MESSAGE-INTEGRITY and FINGERPRINT cover TURN's control messages, not relayed data).
    TurnRelaySocket => Framed;
    // One WebRTC channel, reliable or not as opened at runtime: what both kinds give. SCTP checks
    // each message with CRC32c, keeps message boundaries and drops a duplicate TSN.
    RtcChannel => Checksum, Framed, AtMostOnce;
}
