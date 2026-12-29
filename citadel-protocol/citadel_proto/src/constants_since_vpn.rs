//! The releases from which a pair or a server takes part in what protocols 0.12.20 and 0.12.21
//! added.

/// A server's connect SUCCESS carries the listener addresses it advertises
/// (`ServerMiscSettings::advertised_listeners`): sent only to a client at this release or later,
/// and read only from a server at it, so neither end sees a field it was not built for.
pub const LISTENER_ADVERT_SINCE: (u8, u8, u8) = (0, 12, 21);

/// A managed pair moves its route onto a direct route over IPv6, and back onto IPv4 when that
/// measures worse, and an end holding IPv6 says so (`link::p2p::family_move`): the moves name
/// `Leg::DirectIpv6`, `Leg::DirectIpv4` and `Leg::HoldsIpv6`, which only an end at this release
/// or later reads, so they are only sent to a pair whose other end is at it.
pub const PEER_IPV6_MOVE_SINCE: (u8, u8, u8) = (0, 12, 21);

/// The end that allocates a TURN relay says whose it is, ours or a third party's
/// (`peer::turn_signal`, docs/plans/vpn/08-relay-and-paths.md §8.3): the saying forms are sent
/// only to a peer at this release or later, and an older peer's relays count as nobody's, so VPN
/// traffic never crosses them.
pub const RELAY_CLASS_SINCE: (u8, u8, u8) = (0, 12, 21);

/// A volunteer's tunnel carries VPN frames on their own channel (`CHANNEL_TUNNEL_VPN`), never in
/// the pair's inner connection, and a volunteer says whether it relays them
/// (`VolunteerControl::VpnRelay`): VPN rides a volunteer route only when both ends and the
/// volunteer are at this release or later.
pub const VOLUNTEER_VPN_SINCE: (u8, u8, u8) = (0, 12, 21);

/// The negotiation lane also runs on a client-server connection, so a Hello with its VPN roles
/// (docs/plans/vpn/03-roles-and-hello.md) reaches the server, and a Hello is sent again when a
/// role changes. Above this build's own version on purpose: it opens with the release that ships
/// server, agent and SDK together, when the lead bumps `PATCH_VERSION`.
pub const C2S_NEGOTIATION_SINCE: (u8, u8, u8) = (0, 12, 20);

/// A client may ask its server not to give its address to other members
/// (`PeerSignal::AddressWish`, `proto::address_wish`): asked only of a server at this release or
/// later, since an older one could not decode it.
pub const ADDRESS_WISH_SINCE: (u8, u8, u8) = (0, 12, 21);

/// An account asks its own workspace server to confirm it to the computer whose VPN it wants to
/// use, and the server tells that computer (docs/plans/vpn/07-exit.md §7.10): asked only of a
/// server at this release or later, and a computer below it is not used, since it could not be
/// told.
pub const MEMBER_CONFIRM_SINCE: (u8, u8, u8) = (0, 12, 21);
