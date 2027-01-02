//! Protocol Constants for Citadel Protocol
//!
//! This module defines the core constants used throughout the Citadel Protocol implementation.
//! These constants control protocol behavior, networking parameters, timing, and security settings.
//!
//! # Features
//! - **Version Management**: Protocol version control using semantic versioning
//! - **Network Parameters**: MTU sizes, header lengths, and payload limits
//! - **Timing Constants**: Keep-alive intervals, timeouts, and update frequencies
//! - **Buffer Settings**: Codec and group size limitations
//! - **Port Configuration**: Network port ranges and defaults
//! - **Security Levels**: Update frequency bases for different security levels
//!
//! # Important Notes
//! - Protocol version uses semantic versioning (major.minor.patch)
//! - All timing constants are in nanoseconds unless specified
//! - MTU is set for IPv6 compatibility (1280 bytes)
//! - Buffer sizes are optimized for typical use cases
//! - Security level update frequencies are configurable
//!
//! # Related Components
//! - `proto::packet`: Uses header and payload size constants
//! - `proto::codec`: Uses buffer capacity constants
//! - `proto::validation`: Uses timing constants
//! - `proto::state_subcontainers`: Uses security level constants
//!

use crate::proto::packet::HdpHeader;
use citadel_types::proto::UdpMode;
use embedded_semver::prelude::*;
use lazy_static::lazy_static;

// Note: these values can each be up to 1024 in size, but, to be safe, we fix the upper
// bound to 255 (u8::MAX) to ensure that the values fit inside the u32 bit packer
//
// The version a node announces in its handshake. A node takes part only with a node at or above
// `version_gate::OLDEST_PEER_PROTOCOL_VERSION`, and refuses anything else by name. Each
// `*_SINCE` constant below records the release a feature arrived in. Every one up to 0.12.18
// (`PQ_TRANSPORT_SINCE`) is at or below the oldest admitted version, so each always holds for a
// node this node takes part with; the older-node paths their gates still have are dead, and go
// in their own change. `GIVEN_UP_SINCE` (0.12.19) is above it: its gate decides.
pub const MAJOR_VERSION: u8 = 0;
// 9 -> 10: the per-message nonce KDF moved from SHA3-256 to a BLAKE3 keyed-hash PRF.
// 10 -> 11: the hole-punch coordination stream carries attempt-numbered frames; key-exchange
// signals carry the sender's protocol version; media endpoints exchange transport offers; servers
// answer `GroupBroadcast::AwaitGroup`.
// 11 -> 12: post-quantum sign-in.
pub const MINOR_VERSION: u8 = 12;
// 0 -> 1: liveness probes; re-arming a P2P campaign that gave up.
// 1 -> 2: server path policy and per-pair effective plans; group relay options.
// 2 -> 3: the P2P negotiation lane and disconnect reasons; identity-bound P2P keys; exchanged
// coordination subscriptions; the security-key ceremony.
// 3 -> 4: link-manager modes; session reattach; signed P2P key-exchange stages; account
// recovery; shared path loss; bound waves.
// 4 -> 5: group integrity: signed group messages bound to their sender, per-member delivery
// reports, bounded group backlogs, resumable group state.
// 5 -> 6: resume credentials (sign-in messages and connect STAGE0 carry them); a connect FAILURE
// carries its error code.
// 6 -> 7: a group's order: every group message and Commit is positioned (`GroupBroadcast::Ordered`),
// messages carry an id, a group's options carry its replay setting, and the replay requests.
// 7 -> 8: a client answers its server's liveness probe (`SERVER_LIVENESS_PROBE_SINCE`).
// 8 -> 9: a server answers a held session's reattach over a fresh path (`LINK_REATTACH_SINCE`).
// 9 -> 10: both ends of a managed C2S link journal what they send; a reattach carries each end's
// count and resends what the dead stream lost (`LINK_JOURNAL_SINCE`).
// 10 -> 11: a server holds one session per signed-in device of an account
// (`MULTI_DEVICE_SESSIONS_SINCE`). Patches, not minors: a deployed 0.12.9 node's own gate
// refuses any other minor, so a minor bump would cut every installed client off.
// 11 -> 12: a pair agrees what to open its direct path on, so a native node meets a browser over
// WebRTC; a WebRTC path's probes name its certificates (`DIRECT_TRANSPORTS_SINCE`); a managed
// pair shares the release of its TURN route (an older peer is released alone, after a wait); the
// link-mode exchange has a topic of its own (`UNIQUE_LINK_MODE_TOPIC_SINCE`).
// 12 -> 13: both ends of a P2P QUIC connection present a certificate and confirm, over the
// pair's sealed coordination stream, the certificates each sees (`QUIC_CERT_BINDING_SINCE`); a
// signed key-exchange stage covers its sender's protocol version (`SIGNED_KEX_VERSION_SINCE`).
// 13 -> 14: a signed key-exchange stage carries the stage order its sender asks for per traffic
// class, and a managed pair moves a live route between Direct and TURN (`PATH_MOVES_SINCE`).
// 14 -> 15: a reattach's proof covers its journal counts, and the server's answer is sealed
// (`REATTACH_INTEGRITY_SINCE`), and a session resumes by signed proof over a challenge chain
// (`RESUME_V3_SINCE`).
// 15 -> 16: a v3 resume sends its data before the server's answer (`SWAP_SINCE`), and a P2P
// link resumes by signed proof, on a new route and across a C2S session's replacement, with a
// per-link journal (`P2P_RESUME_SINCE`).
// 16 -> 17: a server answers which of an account's pairs ended, who ended each and when
// (`ENDED_PAIRS_SINCE`).
// 17 -> 18: every TLS connection is post-quantum only, on aws-lc-rs: pure ML-KEM between our
// ends, ML-DSA-65 self-signed certificates (`PQ_TRANSPORT_SINCE`). An older node has no
// post-quantum group, so this is also the oldest admitted version. 18 is also the version that
// opens volunteer relaying and WebRTC standby (`PEER_RELAY_SINCE`, `WEBRTC_STANDBY_SINCE`), which
// 0.15.36 shipped behind it.
// 18 -> 19: two ends that both carry a link settle on one resume of it (`PEER_RESUME_SAFE_SINCE`);
// a server keeps a pair's routes for the exchange accepted last
// (`LATER_EXCHANGE_ROUTES_KEPT_SINCE`); a resume names the resumes its client gave up on, and so
// does the acknowledgement of a link a rekey sent (`GIVEN_UP_SINCE`).
// 19 -> 20: a pair on WebRTC starts ICE again on the connection it has when a device changes its
// network (`WEBRTC_RESTART_SINCE`); a dead TURN route is moved onto another (`TURN_RENEWAL_SINCE`).
// 20 -> 21: a client-server connection runs the negotiation lane, so roles travel in `Hello` on
// every connection (`C2S_NEGOTIATION_SINCE`).
// 21 -> 22: a server's connect SUCCESS carries the listener addresses it advertises, so a client
// races, heals onto and upgrades to its other address family (`LISTENER_ADVERT_SINCE`), and a
// managed pair moves onto IPv6, back when it is worse, and off a relay to either
// (`PEER_IPV6_MOVE_SINCE`). The end that allocates a TURN relay says whether it is ours, so VPN
// traffic crosses only our relays (`RELAY_CLASS_SINCE`).
#[cfg(not(feature = "nat-lab"))]
pub const PATCH_VERSION: u8 = 22;
/// The NAT lab's build claims the version that opens volunteer relaying (the `nat-lab` feature).
#[cfg(feature = "nat-lab")]
pub const PATCH_VERSION: u8 = PEER_RELAY_SINCE.2;

/// What the shipped-artifact scan finds in a NAT-lab build: read whenever the version is.
#[cfg(feature = "nat-lab")]
const NAT_LAB_MARKER: &str = "citadel-test-surface:nat-lab-protocol-version";

/// What the release scan finds in a build with the `vpn` feature, and must not find in one
/// without (docs/plans/vpn/09-build-flag.md §9.4): read whenever the version is.
#[cfg(feature = "vpn")]
pub const VPN_MARKER: &str = "citadel-vpn-surface:compiled-in";

#[path = "constants_since.rs"]
mod since;
pub use since::*;
#[path = "constants_since_vpn.rs"]
mod since_vpn;
pub use since_vpn::*;

lazy_static! {
    pub static ref PROTOCOL_VERSION: u32 = {
        #[cfg(feature = "nat-lab")]
        log::warn!(target: "citadel", "{}", std::hint::black_box(NAT_LAB_MARKER));
        #[cfg(feature = "vpn")]
        let _ = std::hint::black_box(VPN_MARKER);
        Semver::new(MAJOR_VERSION as _, MINOR_VERSION as _, PATCH_VERSION as _)
            .to_u32()
            .unwrap()
    };
}

/// by default, the UDP is not initialized
pub const UDP_MODE: UdpMode = UdpMode::Disabled;
/// For calculating network latency
pub const NANOSECONDS_PER_SECOND: i64 = 1_000_000_000;
/// The HDP header len
pub const HDP_HEADER_BYTE_LEN: usize = std::mem::size_of::<HdpHeader>();
/// the initial reconnect delay
pub const INITIAL_RECONNECT_LOCKOUT_TIME_NS: i64 = NANOSECONDS_PER_SECOND;
pub const KEEP_ALIVE_INTERVAL_MS: u64 = 60000 * 15; // every 15 minutes
/// The keep alive max interval
pub const KEEP_ALIVE_TIMEOUT_NS: i64 = (KEEP_ALIVE_INTERVAL_MS * 3 * 1_000_000) as i64;
/// For setting up the GroupReceivers
pub const GROUP_TIMEOUT_MS: usize = KEEP_ALIVE_INTERVAL_MS as usize;
pub const INDIVIDUAL_WAVE_TIMEOUT_MS: usize = GROUP_TIMEOUT_MS / 2;
pub const DO_DEREGISTER_EXPIRE_TIME_NS: i64 = KEEP_ALIVE_TIMEOUT_NS;

/// The frequency at which KEEP_ALIVES need to be sent through the system
pub const FIREWALL_KEEP_ALIVE_UDP: std::time::Duration = std::time::Duration::from_secs(60);
/// The AEAD security level every UDP stream packet is sealed at unless the application calls
/// `OutboundUdpSender::set_security_level`. UDP is the low-latency, unreliable channel: a single
/// layer keeps per-datagram overhead at one `MESSAGE_PACKET_PER_LAYER_OVERHEAD` and maximises
/// the payload budget (each extra layer costs 32 bytes of a ~1.2 KB datagram).
pub const UDP_STREAM_SECURITY_LEVEL: citadel_types::crypto::SecurityLevel =
    citadel_types::crypto::SecurityLevel::Standard;
/// Maximum number of queued UDP payloads sealed under one crypto-state borrow and handed to the
/// transport sink before a flush. Bounds per-wake latency while amortising the StateContainer
/// lock across a burst (e.g. the fragments of one media frame).
pub const UDP_OUTBOUND_DRAIN_BATCH: usize = 32;
/// Maximum number of datagrams allowed to queue behind a stalled UDP sink before the oldest are
/// dropped. Real-time media wants fresh data to win over stale data; ~512 x 1.2 KB = ~600 KB.
pub const UDP_OUTBOUND_MAX_QUEUED: usize = 512;
/// Conservative per-datagram ceiling for the raw (hole-punched) UDP socket path: the IPv6
/// minimum MTU (1280) minus the IPv6 (40) and UDP (8) headers, so it is never fragmented on path.
pub const RAW_UDP_SAFE_DATAGRAM_LEN: usize = 1280 - 40 - 8;
/// How many bytes are stored
pub const CODEC_BUFFER_CAPACITY: usize = u16::MAX as usize;
/// The minimum number of bytes allocated in the codec
pub const CODEC_MIN_BUFFER: usize = 8192;
/// How long the server holds a registration invite for its target to answer, before answering
/// it as timed out. (A deregistration's posting lasts only `SIMULTANEOUS_DEREGISTER_WINDOW`.)
pub const PEER_POSTING_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(60 * 60);
/// After the time defined below, any incomplete packet groups will be discarded
pub const GROUP_EXPIRE_TIME_MS: std::time::Duration = std::time::Duration::from_millis(60000);
/// After this time, the registration state is invalidated
pub const DO_REGISTER_EXPIRE_TIME_MS: std::time::Duration = std::time::Duration::from_millis(10000);
/// After this time, the connect state is invalidated
pub const DO_CONNECT_EXPIRE_TIME_MS: std::time::Duration = std::time::Duration::from_millis(8000);
/// The minimum time (in nanoseconds) per rekey (nanoseconds per update)
pub const REKEY_UPDATE_FREQUENCY_STANDARD: u64 = 480 * 1_000_000_000;
/// The minimum time (in nanoseconds) per rekey (nanoseconds per update)
pub const REKEY_UPDATE_FREQUENCY_REINFORCED: u64 = 480 * 1_000_000_000;
/// The minimum time (in nanoseconds) per rekey (nanoseconds per update)
pub const REKEY_UPDATE_FREQUENCY_HIGH: u64 = 480 * 1_000_000_000;
/// The minimum time (in nanoseconds) per rekey (nanoseconds per update)
pub const REKEY_UPDATE_FREQUENCY_ULTRA: u64 = 480 * 1_000_000_000;
/// The minimum time (in nanoseconds) per rekey (nanoseconds per update)
pub const REKEY_UPDATE_FREQUENCY_EXTREME: u64 = 480 * 1_000_000_000;
/// For ensuring that the hole-punching process begin at about the same time (required)
/// this is applied to the ping. If the ping is 200ms, the a multiplier of 2.0 will mean that in 200*2.0 = 400ms,
/// the hole-punching process will begin
pub const HOLE_PUNCH_SYNC_TIME_MULTIPLIER: f64 = 2.0f64;
/// the preconnect + connect stage will be limited by this duration
pub const LOGIN_EXPIRATION_TIME: std::time::Duration = std::time::Duration::from_secs(20);
pub const TCP_CONN_TIMEOUT: std::time::Duration =
    citadel_types::proto::timing::TRANSPORT_CONNECT_TIMEOUT;

pub const MAX_OUTGOING_UNPROCESSED_REQUESTS: usize = 512;

#[cfg(test)]
#[path = "constants_tests.rs"]
mod tests;
