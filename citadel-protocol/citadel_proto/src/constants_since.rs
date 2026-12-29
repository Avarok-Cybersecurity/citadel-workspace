//! The release each protocol feature arrived in, and the test of a peer's version against one.

use embedded_semver::prelude::*;

/// Each end of a pair names the transports it can open a direct path on, and a probe over a
/// WebRTC path names the certificates its sender sees. An older browser is met as before, with
/// the nonce alone; an older native node opens QUIC paths only.
pub const DIRECT_TRANSPORTS_SINCE: (u8, u8, u8) = (0, 12, 12);

/// Every P2P QUIC connection is bound to the pair's session: each end presents a certificate,
/// and the connection becomes a route only once both ends have confirmed, over their sealed
/// coordination stream, that they see the same two (`peer::quic_binding`). A connection to an
/// older peer is used as before and logged as transport-unbound. The check holds for every peer
/// once `version_gate::OLDEST_PEER_PROTOCOL_VERSION` reaches this release; the older-peer path
/// is then dead and is removed with it.
pub const QUIC_CERT_BINDING_SINCE: (u8, u8, u8) = (0, 12, 13);

/// A signed key-exchange stage covers the protocol version its sender announces
/// (`peer::kex_version`), so a relay cannot make a peer look older than it is. A peer from before
/// signs no version and is taken at its word, as before; a peer whose signed stage names a
/// version is held to it.
pub const SIGNED_KEX_VERSION_SINCE: (u8, u8, u8) = (0, 12, 13);

/// Each signed key-exchange stage carries the stage order its sender asks for, per traffic class
/// (`peer::kex_order`), and a managed pair whose two stages were both signed runs the order both
/// asked for and moves a live route sideways between Direct and TURN, make-before-break
/// (`link::p2p::moves`). A pair with an older end, or an unsigned stage, keeps the server-stamped
/// order and today's moves. Mandatory later: once `version_gate::OLDEST_PEER_PROTOCOL_VERSION`
/// reaches this release, a signed stage without an order is refused like one without a version,
/// and the older-pair path is removed with it.
pub const PATH_MOVES_SINCE: (u8, u8, u8) = (0, 12, 14);

/// A pair exchanges its link-manager modes on a topic of its own. Before, the exchange used the
/// id of the topic a legacy campaign shares the loss of its direct route on.
pub const UNIQUE_LINK_MODE_TOPIC_SINCE: (u8, u8, u8) = (0, 12, 12);

/// A session is one device's: a server holds several devices of an account at once, and tells a
/// revoked device's session why it ends (`ErrorCode::DeviceRevoked`). An older node is admitted
/// as its account's first device and is only stopped, since it cannot read the new code.
pub const MULTI_DEVICE_SESSIONS_SINCE: (u8, u8, u8) = (0, 12, 11);

/// Media endpoints send and expect a transport offer as the first message on the reliable lane.
pub const MEDIA_TRANSPORT_OFFER_SINCE: (u8, u8, u8) = (0, 10, 1);

/// The server answers `GroupBroadcast::AwaitGroup`, so a joiner waits for the owner's group.
pub const AWAIT_GROUP_SINCE: (u8, u8, u8) = (0, 11, 0);

/// Group Commit acknowledgement: a member sends `GroupBroadcast::CommitApplied` after processing
/// a Commit, the server answers the owner with `GroupBroadcast::CommitSettled` once every member
/// it delivered the Commit to has, and the owner releases a joiner's Welcome only then.
pub const GROUP_COMMIT_ACK_SINCE: (u8, u8, u8) = (0, 11, 1);

/// Session resume tokens: a server issues one in connect SUCCESS and accepts it back at STAGE0 as
/// proof that a login is the held session's own client (see `proto::session_resume`).
pub const SESSION_RESUME_SINCE: (u8, u8, u8) = (0, 11, 2);

/// Post-quantum sign-in (see `proto::pq_sign_in`): a client sends connect `AUTH_START` before
/// STAGE0 and register `PQ_START` before STAGE2, and the server proves the account's ML-KEM
/// factors instead of verifying an Argon2 hash.
pub const PQ_SIGN_IN_SINCE: (u8, u8, u8) = (0, 12, 0);

/// The server answers a liveness probe: a `KEEP_ALIVE` with `cmd_aux` PROBE, echoed at once (see
/// `proto::server_probe`).
pub const SERVER_PROBE_SINCE: (u8, u8, u8) = (0, 12, 1);

/// A client answers its server's liveness probe at once (`PROBE`, answered `PROBE_REPLY`), so a
/// server learns within its `KeepAlivePolicy` that a client whose link never closed has gone.
pub const SERVER_LIVENESS_PROBE_SINCE: (u8, u8, u8) = (0, 12, 8);

/// A P2P campaign that gave up parks on the coordination endpoint instead of ending, so either
/// peer can re-arm it (`PeerChannel::upgrade`).
pub const PATH_REARM_SINCE: (u8, u8, u8) = (0, 12, 1);

/// The server sends its `PathPolicy` in connect SUCCESS; peers offer their path restrictions in
/// each key exchange and execute the `EffectivePlan` the server stamps into it.
pub const PATH_POLICY_SINCE: (u8, u8, u8) = (0, 12, 2);

/// The server honours a group's relay options: it mails an `ephemeral` group's broadcasts to no
/// offline member, and holds each message to the group's `limits`, answering a refused one with
/// `GroupBroadcast::MessageRefused`. A client refuses to create a group with either option on a
/// server below it.
pub const GROUP_RELAY_OPTIONS_SINCE: (u8, u8, u8) = (0, 12, 2);

/// P2P connections carry a negotiation lane: control frames on the reliable stream, beginning
/// with each side's `Hello`, that the SDK takes out before the application sees them
/// (`proto::peer::negotiation::lane`). The server copies a deliberate disconnect's `reason` into
/// the `PeerSignal::Disconnect` it sends on.
pub const NEGOTIATION_SINCE: (u8, u8, u8) = (0, 12, 3);

/// A P2P key exchange binds its keys to the connection they are for: both peers mix the
/// initiator's CID, the responder's CID and the connection's id into the exchange
/// (`proto::peer::p2p_seal_binding`), so a packet is accepted only under the connection it was
/// sealed for.
pub const IDENTITY_BOUND_SEAL_SINCE: (u8, u8, u8) = (0, 12, 3);

/// Hole-punch and P2P coordination endpoints speak
/// `netbeam::sync::wire::WireRevision::Exchanged`.
pub const EXCHANGED_SUBSCRIPTIONS_SINCE: (u8, u8, u8) = (0, 12, 3);

/// Sign-in messages carry the security-key ceremony: a server names the WebAuthn relying party
/// its keys are scoped to and the keys an enrolment must avoid, and a client enrolling a key
/// creates its credential after the challenge.
pub const SECURITY_KEY_CEREMONY_SINCE: (u8, u8, u8) = (0, 12, 3);

/// The server recovers accounts: after register STAGE1 it reads `RECOVER_START` (a device with no
/// bundle proves the account's recovery phrase inside the fresh key exchange, and that exchange's
/// ratchet becomes the account's bundle), it challenges a recovery phrase offered at sign-in, and
/// it reads the management changes `SetPassword` and `RegenerateRecoveryPhrase`.
pub const RECOVERY_SINCE: (u8, u8, u8) = (0, 12, 4);

/// A client may reattach a held session over a new path with the same seal, and a server answers
/// it (`proto::link::reattach`, `ROBUST-CONNECTION-MANAGER.md` §5.2). Its frames were defined in
/// 0.12.4, but no server answered one before 0.12.9.
pub const LINK_REATTACH_SINCE: (u8, u8, u8) = (0, 12, 9);

/// Both ends of a managed C2S link journal the frames they send and acknowledge the frames they
/// receive, and a reattach carries each end's count (`proto::link::journal`). A session is held
/// for a reattach only between two such ends: an older one's reattach resends nothing, so the
/// session it would keep could have lost a frame. With an older end, a dropped session ends and
/// its client signs in afresh, as before managed links.
pub const LINK_JOURNAL_SINCE: (u8, u8, u8) = (0, 12, 10);

/// A reattach's proof seals every count its binding carries, and the server's answer is sealed
/// under the session's ratchet (`proto::link::reattach::proof`). Before it, the counts and the
/// answer crossed unauthenticated, so whoever read inside the transport could rewrite them and
/// leave the session with a hole in it. Between an end at or after it and an older one, both
/// keep the older form, which the older end reads. Mandatory later: once
/// `version_gate::OLDEST_PEER_PROTOCOL_VERSION` reaches this release, the older form goes.
pub const REATTACH_INTEGRITY_SINCE: (u8, u8, u8) = (0, 12, 15);

/// Reattach v3 (`proto::link::reattach::v3`): a managed server issues each session a challenge in
/// its sealed SUCCESS, and its client resumes by signed proof over it. Shipped in the same release
/// as `REATTACH_INTEGRITY_SINCE`; a 0.12.15 client that registers no resume key heals with v2, so
/// the server locks a session to v3 only once its key is registered.
pub const RESUME_V3_SINCE: (u8, u8, u8) = (0, 12, 15);

/// The v3 swap (SWAP.md): a resuming client writes its journal's resends and new data straight
/// after its `Resume`, before the server's answer, and confirms with a raw frame among them; the
/// server reads them after its answer, skips by count what it already has, and commits on the
/// confirmation. Between two ends at or after it; a 0.12.15 end keeps the 1-RTT heal.
pub const SWAP_SINCE: (u8, u8, u8) = (0, 12, 16);
/// Reattach v3 for P2P links (docs/plans/zero-rtt-resumption/P2P.md): resumption offers, a new
/// route joining its link by proof, a link parked across its peer's involuntary session end
/// (`DisconnectReason::SessionParked`), `PeerSignal::P2pResume` and the per-link journal on every
/// route. Not in 0.12.15, which ships C2S v3 alone: a 0.12.15 peer or server is sent none of it,
/// and its pairs keep the pre-v3 behaviour.
pub const P2P_RESUME_SINCE: (u8, u8, u8) = (0, 12, 16);

/// Volunteer peer relaying (docs/plans/network-topology/VOLUNTEER-RELAY.md): `VolunteerAdvert`,
/// the tunnel messages, `PathOffer.peer_relay_capable` and `PairFeasibility.peer_relay`. A
/// volunteer forwards only when requester, volunteer and target are all at or above it, and a
/// peer below it is never sent any of it. Above this build's own version on purpose: the tenant
/// policy already enables `PathKind::PeerRelay`, so this gate is the only thing between today and
/// activation, and it opens only in the release that ships server, agent and SDK together (V13).
pub const PEER_RELAY_SINCE: (u8, u8, u8) = (0, 12, 18);

/// A WebRTC pair on a direct route keeps a relay-only route warm beside it, which replaces the
/// direct one at once when it is lost (`state_container::live_standby`). Opens in the release
/// that opens volunteer relaying, and only with it.
pub const WEBRTC_STANDBY_SINCE: (u8, u8, u8) = PEER_RELAY_SINCE;

/// P2P pairs exchange their link-manager modes on the coordination endpoint before any path work
/// (`link::p2p::agree`).
pub const LINK_MODE_SINCE: (u8, u8, u8) = (0, 12, 4);

/// P2P key-exchange stages carry a signature by the sending account's identity key over the
/// exchange's transcript (`proto::peer::kex_auth`). Each side signs its stage whenever its
/// account has an identity key. Whether an unsigned stage is accepted is decided by the key
/// pinned for the peer, never by the version a stage claims.
pub const P2P_KEX_SIGNED_SINCE: (u8, u8, u8) = (0, 12, 4);

/// A P2P campaign shares a lost direct path (`p2p_retry::wait_for_shared_fall_back`): the first
/// peer to lose the route wakes the other over the coordination endpoint, so both fall back and
/// meet for the retry together.
pub const PATH_LOSS_SHARED_SINCE: (u8, u8, u8) = (0, 12, 4);

/// Group messages are signed by their sender's leaf and bound to the relaying session; sends are
/// answered per member; members resume their kept group state and read what was held for them.
pub const GROUP_INTEGRITY_SINCE: (u8, u8, u8) = (0, 12, 5);

/// Every TLS connection is post-quantum only, on aws-lc-rs (`citadel_wire::pq_tls`): pure ML-KEM
/// between our ends, the hybrid X25519MLKEM768 only where a browser or Cloudflare is the other
/// end, and ML-DSA-65 self-signed certificates. A node before this release runs ring, whose only
/// groups are classical, so no TLS connection could reach it: this is also
/// `version_gate::OLDEST_PEER_PROTOCOL_VERSION`.
pub const PQ_TRANSPORT_SINCE: (u8, u8, u8) = (0, 12, 18);

/// A server answers `PeerSignal::GetEndedPairs`: the pairs an account was in that ended, who
/// ended each and when. A client asks only a server at this release or later; an older one could
/// not decode the question and would drop it unanswered, so the reason is left unknown instead.
pub const ENDED_PAIRS_SINCE: (u8, u8, u8) = (0, 12, 17);

/// Two ends that both carry a link to their next sessions both resume it. From this release an
/// end settles that crossing itself; an earlier end can end the resumed link on its side alone.
/// A server routes a resume it cannot vouch for only between two ends from this release on
/// (`packet_processor::peer::server::held_resume`).
pub const PEER_RESUME_SAFE_SINCE: (u8, u8, u8) = (0, 12, 19);

/// Whether this build settles a crossing of two resumes itself. A build that does not must
/// report a version before `PEER_RESUME_SAFE_SINCE`, or servers would route it resumes it can
/// end on one side alone.
pub(crate) const SETTLES_CROSSED_RESUMES: bool = true;

const _: () = {
    const fn ordinal(major: u8, minor: u8, patch: u8) -> u32 {
        ((major as u32) << 16) | ((minor as u32) << 8) | patch as u32
    }
    let (major, minor, patch) = PEER_RESUME_SAFE_SINCE;
    let this = ordinal(
        super::MAJOR_VERSION,
        super::MINOR_VERSION,
        super::PATCH_VERSION,
    );
    let reached = this >= ordinal(major, minor, patch);
    assert!(
        SETTLES_CROSSED_RESUMES || !reached,
        "this build reports PEER_RESUME_SAFE_SINCE or later and does not settle crossed resumes"
    );
};

/// A server leaves a pair's routes when a refusal names one exchange accepted over them while
/// another accepted over them is open (`state_container::relay_route::record`). An end
/// refuses an exchange that ended on its side alone only through a server from this release on
/// (`peer::negotiation::ended_exchange`).
pub const LATER_EXCHANGE_ROUTES_KEPT_SINCE: (u8, u8, u8) = (0, 12, 19);

/// A v3 resume names the resumes its client gave up on over the same link, and a client's
/// acknowledgement of a link a rekey sent names them too (`link::reattach::v3::given_up`). A
/// server reads them only from a client that signed in at this release or later, and a client
/// sends them only to such a server: an older one would read the frame as one whose proof does
/// not open.
pub const GIVEN_UP_SINCE: (u8, u8, u8) = (0, 12, 19);

/// A pair on a WebRTC path starts ICE again over its coordination endpoint when either end's
/// network changes (`webrtc_path::restart`). An older end never joins the exchange.
pub const WEBRTC_RESTART_SINCE: (u8, u8, u8) = (0, 12, 20);

/// Whether an adjacent node's protocol version is known and at least `since`. An unknown or
/// unparseable version is not.
pub fn protocol_version_at_least(version: Option<u32>, since: (u8, u8, u8)) -> bool {
    let Some(version) = version.and_then(|v| Semver::from_u32(v).ok()) else {
        return false;
    };
    let since = (since.0 as usize, since.1 as usize, since.2 as usize);
    (version.major, version.minor, version.patch) >= since
}

/// File and object waves carry their object, group, index and ratchet version as associated
/// data (`citadel_crypt::scramble::wave_binding`).
pub const WAVE_BINDING_SINCE: (u8, u8, u8) = (0, 12, 4);
