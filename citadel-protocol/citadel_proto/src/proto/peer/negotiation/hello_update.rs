//! A Hello sent again on a live lane (docs/plans/vpn/03-roles-and-hello.md §3.2): when a role
//! changes, a side sends its whole Hello again, and the peer keeps the newest. The rules are here,
//! pure; the driver and [`NegotiationLane`](super::lane::NegotiationLane) apply them.

use citadel_negotiation::{Hello, PeerSupport, SettingId};

/// Why this side may not replace its Hello.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum HelloUpdateError {
    /// The lane has no Hello yet: the first one is the one `open_negotiation` sends.
    NotOpened,
    /// A Hello names its protocol once; a later one may not change it.
    OtherProtocol,
    /// A setting this side has taken in band would lose its in-band offer under a running
    /// negotiator.
    DropsTakenSetting(SettingId),
}

/// Whether `next` may replace `current` while `taken` settings are being negotiated in band.
pub(crate) fn may_replace(
    current: Option<&Hello>,
    next: &Hello,
    taken: impl IntoIterator<Item = SettingId>,
) -> Result<(), HelloUpdateError> {
    let current = current.ok_or(HelloUpdateError::NotOpened)?;
    if current.protocol != next.protocol {
        return Err(HelloUpdateError::OtherProtocol);
    }
    match taken
        .into_iter()
        .find(|setting| next.support_for(*setting) != PeerSupport::InBand)
    {
        Some(setting) => Err(HelloUpdateError::DropsTakenSetting(setting)),
        None => Ok(()),
    }
}

/// Takes a Hello from the peer: the newest within bounds replaces the last, and bumps `seen` so
/// a watcher wakes. One over its bounds, or naming another protocol than the first, is dropped.
pub(crate) fn take_peer_hello(last: &mut Option<Hello>, seen: &mut u64, hello: Hello) -> bool {
    if let Err(err) = hello.check_bounds() {
        log::warn!(target: "citadel", "negotiation lane: dropping the peer's Hello: {err:?}");
        return false;
    }
    if let Some(first) = last.as_ref() {
        if first.protocol != hello.protocol {
            log::warn!(target: "citadel", "negotiation lane: dropping a Hello that changes protocol {} to {}", first.protocol, hello.protocol);
            return false;
        }
    }
    *last = Some(hello);
    *seen += 1;
    true
}

/// Whether the lane runs on a client-server connection to a server at `server_version`: only at
/// `C2S_NEGOTIATION_SINCE`, so an older server is never sent a lane frame it would hand on.
pub fn c2s_lane_runs(server_version: Option<u32>) -> bool {
    crate::constants::protocol_version_at_least(
        server_version,
        crate::constants::C2S_NEGOTIATION_SINCE,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use citadel_negotiation::frame::MAX_HELLO_BODIES;
    use citadel_negotiation::{CapabilityBits, VpnRoles};

    const S: SettingId = SettingId(1);

    fn hello(protocol: u32, in_band: bool) -> Hello {
        let bits = match in_band {
            true => CapabilityBits::IN_BAND,
            false => CapabilityBits(0),
        };
        Hello::new(protocol, vec![(S, bits)])
    }

    #[test]
    fn the_client_server_lane_waits_for_its_gate() {
        let at = |patch: u8| {
            let (major, minor, _) = crate::constants::C2S_NEGOTIATION_SINCE;
            embedded_semver::Semver::new(major as usize, minor as usize, patch as usize).to_u32()
        };
        let gate = crate::constants::C2S_NEGOTIATION_SINCE.2;
        assert!(c2s_lane_runs(at(gate).ok()));
        assert!(!c2s_lane_runs(at(gate - 1).ok()));
        assert!(!c2s_lane_runs(None));
    }

    #[test]
    fn a_later_hello_replaces_the_last_and_wakes_watchers() {
        let (mut last, mut seen) = (None, 0);
        assert!(take_peer_hello(&mut last, &mut seen, hello(1, true)));
        let roles = VpnRoles {
            relay: true,
            server: false,
        };
        let next = hello(1, true).with_vpn_roles(roles);
        assert!(take_peer_hello(&mut last, &mut seen, next));
        assert_eq!(seen, 2);
        assert_eq!(last.unwrap().vpn_roles(), roles);
    }

    #[test]
    fn a_peer_hello_out_of_bounds_or_changing_protocol_is_dropped() {
        let (mut last, mut seen) = (None, 0);
        let mut big = hello(1, true);
        big.bodies = Some(vec![(S, vec![0]); MAX_HELLO_BODIES + 1]);
        assert!(!take_peer_hello(&mut last, &mut seen, big));
        assert!(last.is_none());
        assert!(take_peer_hello(&mut last, &mut seen, hello(1, true)));
        assert!(!take_peer_hello(&mut last, &mut seen, hello(2, true)));
        assert_eq!((last.unwrap().protocol, seen), (1, 1));
    }

    #[test]
    fn this_side_may_replace_its_hello_only_keeping_what_runs() {
        let current = hello(1, true);
        assert_eq!(
            may_replace(None, &current, []),
            Err(HelloUpdateError::NotOpened)
        );
        assert_eq!(
            may_replace(Some(&current), &hello(2, true), []),
            Err(HelloUpdateError::OtherProtocol)
        );
        assert_eq!(
            may_replace(Some(&current), &hello(1, false), [S]),
            Err(HelloUpdateError::DropsTakenSetting(S))
        );
        assert_eq!(may_replace(Some(&current), &hello(1, false), []), Ok(()));
        let roles = VpnRoles {
            relay: false,
            server: true,
        };
        assert_eq!(
            may_replace(Some(&current), &current.clone().with_vpn_roles(roles), [S]),
            Ok(())
        );
    }
}
