//! The VPN tag (docs/plans/vpn/04-data-path.md §4.4, 08-relay-and-paths.md §8.1). Vocabulary:
//! present in every build, so a build with the `vpn` feature and one without agree on the numbers.
//! A build without the feature handles none of them, which makes it the `off` role by construction.

/// The `cmd_aux` value of a datagram (`cmd_primary = UDP`) that carries a VPN frame. Beside
/// `STREAM` (0), `KEEP_ALIVE` (1) and `HOLE_PUNCH` (2).
pub const UDP_CMD_AUX_VPN: u8 = 3;

/// The volunteer tunnel-frame channel an end uses while it sends VPN datagrams on a tunnel:
/// `[CHANNEL_TUNNEL_VPN][tid: u32 BE][payload]`, the same layout as `CHANNEL_TUNNEL`'s. A
/// volunteer cannot read the inner header, so the fact is repeated here.
pub const CHANNEL_TUNNEL_VPN: u8 = 2;

/// The whole of a relay's VPN logic: a frame is forwarded unless it is tagged VPN and this node's
/// VPN relay setting is off. A build without the `vpn` feature has no setting, and passes `false`.
pub const fn forwards(tagged_vpn: bool, vpn_relay: bool) -> bool {
    !tagged_vpn || vpn_relay
}

/// The reason a relay gives, through its existing outcome and notices, for a dropped frame.
pub const DROPPED_VPN_RELAY_OFF: &str = "VPN relay is off";

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn forwards_everything_but_vpn_when_the_setting_is_off() {
        assert!(forwards(false, false));
        assert!(forwards(false, true));
        assert!(forwards(true, true));
        assert!(!forwards(true, false));
    }

    #[test]
    fn the_tag_values_do_not_collide_with_existing_ones() {
        // udp::STREAM, KEEP_ALIVE, HOLE_PUNCH
        assert!(![0u8, 1, 2].contains(&UDP_CMD_AUX_VPN));
        assert_ne!(
            CHANNEL_TUNNEL_VPN,
            crate::proto::volunteer::frame::CHANNEL_UDP
        );
        assert_ne!(
            CHANNEL_TUNNEL_VPN,
            crate::proto::volunteer::frame::CHANNEL_TUNNEL
        );
    }
}
