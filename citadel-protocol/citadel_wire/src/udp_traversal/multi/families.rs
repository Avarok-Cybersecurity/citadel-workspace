//! When each socket of a dual-stack punch starts (plan 18): IPv6 at once, IPv4 after the head
//! start beside an IPv6 socket with a candidate, and a one-family punch's other family not at all.

use crate::udp_traversal::punch_budget::PunchFamilies;
use citadel_io::tokio::net::UdpSocket;
use citadel_types::proto::Family;
use std::net::SocketAddr;
use std::time::Duration;

/// Per socket, when it starts punching its `addrs`; `None`: it does not punch. A one-family
/// punch with nothing of its family to punch fails now rather than waiting out its attempt.
pub(super) fn start_times(
    sockets: &[UdpSocket],
    addrs: &[Vec<SocketAddr>],
    families: PunchFamilies,
) -> Result<Vec<Option<Duration>>, anyhow::Error> {
    let family_of = |socket: &UdpSocket| socket.local_addr().ok().map(|a| Family::of(&a));
    let punches = |family: Family| {
        sockets
            .iter()
            .zip(addrs)
            .any(|(socket, addrs)| family_of(socket) == Some(family) && !addrs.is_empty())
    };
    if let PunchFamilies::Only(family) = families {
        anyhow::ensure!(
            punches(family),
            "a {family:?}-only punch has nothing to punch"
        );
    }
    let ipv6_tried = families.start_after(Family::V6, false).is_some() && punches(Family::V6);
    Ok(sockets
        .iter()
        .map(|socket| family_of(socket).and_then(|f| families.start_after(f, ipv6_tried)))
        .collect())
}
