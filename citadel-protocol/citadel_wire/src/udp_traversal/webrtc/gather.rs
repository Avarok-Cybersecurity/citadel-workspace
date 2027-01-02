//! Which addresses a peer may reach this node at: ICE candidates and the sockets behind them.

use std::io;
use std::net::{IpAddr, SocketAddr};
use std::sync::Arc;
use std::time::SystemTime;

use citadel_io::time::{timeout, Duration};
use citadel_io::tokio::net::UdpSocket;
use str0m::Candidate;

use super::connection::failed;
use super::paths::Paths;
use crate::exports::tokio_rustls::rustls;
use crate::nat_identification::NatType;
use crate::stun_servers::StunServers;
use crate::udp_traversal::turn_relay::{
    allocate_raced, TransportOrder, TurnAllocation, TurnServerCredential, RECOVERING_STAGGER,
    STAGGER,
};

/// How long an end with addresses of its own waits for a relay as well: what a browser waits.
const RELAY_PATIENCE: Duration = Duration::from_secs(4);

/// How long gathering waits for what may never answer.
#[derive(Clone, Copy)]
struct Pace {
    /// For the public address; `None` is as long as asking for it takes.
    stun: Option<Duration>,
    /// Before the next relay is tried beside the ones that have not answered.
    stagger: Duration,
}

const OPENING: Pace = Pace {
    stun: None,
    stagger: STAGGER,
};

/// An end that moved to another network has a silent call meanwhile. A STUN server that answers
/// does so in one round trip, and where UDP is blocked none ever will.
const RECOVERING: Pace = Pace {
    stun: Some(Duration::from_millis(400)),
    stagger: RECOVERING_STAGGER,
};

/// The TURN servers a relayed path may use, and the TLS their `turns:` forms are checked with.
#[derive(Clone)]
pub struct RelaySource {
    pub servers: Vec<TurnServerCredential>,
    pub tls: Arc<rustls::ClientConfig>,
}

/// How a peer may reach this node.
#[derive(Clone)]
pub enum RtcReach {
    /// Through a relay only: no address of this device is offered, and no socket of it listens.
    RelayOnly(RelaySource),
    /// At this device's own addresses, the public one `stun_servers` observe, and a relay when
    /// there is one.
    Any {
        local_ips: Vec<IpAddr>,
        stun_servers: StunServers,
        relay: Option<RelaySource>,
    },
}

async fn allocate(relay: RelaySource, stagger: Duration) -> io::Result<TurnAllocation> {
    let now = SystemTime::now();
    let usable: Vec<_> = relay
        .servers
        .iter()
        .filter(|server| !server.is_expired_at(now))
        .collect();
    let tls = Some(relay.tls.clone());
    allocate_raced(&usable, tls, TransportOrder::UdpFirst, stagger).await
}

fn relayed(allocation: &TurnAllocation) -> io::Result<Candidate> {
    let leg = allocation
        .local_addr()
        .ok_or_else(|| io::Error::other("the TURN allocation has no local address"))?;
    Candidate::relayed(allocation.relayed_addr(), leg, "udp")
        .map_err(|e| failed("the relayed address", e))
}

/// A socket on `ip`, and the candidates it answers at.
async fn listen(
    ip: IpAddr,
    stun_servers: &StunServers,
    patience: Option<Duration>,
) -> io::Result<(SocketAddr, UdpSocket, Vec<Candidate>)> {
    let socket = citadel_io::egress::bind_udp(SocketAddr::new(ip, 0))?;
    let local = socket.local_addr()?;
    let mut candidates =
        vec![Candidate::host(local, "udp").map_err(|e| failed("a local address", e))?];
    let asking = NatType::get_reflexive_addr(&socket, stun_servers);
    let seen = match patience {
        Some(patience) => timeout(patience, asking).await.unwrap_or(None),
        None => asking.await,
    };
    if let Some(public) = seen.filter(|public| *public != local) {
        candidates.push(
            Candidate::server_reflexive(public, local, "udp")
                .map_err(|e| failed("the public address", e))?,
        );
    }
    Ok((local, socket, candidates))
}

/// The addresses to open a connection at.
pub(super) async fn gather(reach: RtcReach) -> io::Result<(Paths, Vec<Candidate>)> {
    gather_at(reach, OPENING).await
}

/// The addresses to go on at, with a connection that is up and silent.
pub(super) async fn gather_after_a_move(reach: RtcReach) -> io::Result<(Paths, Vec<Candidate>)> {
    gather_at(reach, RECOVERING).await
}

async fn gather_at(reach: RtcReach, pace: Pace) -> io::Result<(Paths, Vec<Candidate>)> {
    let (local_ips, stun_servers, relay) = match reach {
        RtcReach::RelayOnly(relay) => {
            let allocation = allocate(relay, pace.stagger).await?;
            let candidate = relayed(&allocation)?;
            return Ok((Paths::new(Vec::new(), Some(allocation)), vec![candidate]));
        }
        RtcReach::Any {
            local_ips,
            stun_servers,
            relay,
        } => (local_ips, stun_servers, relay),
    };
    let listening = futures::future::join_all(
        local_ips
            .iter()
            .map(|ip| listen(*ip, &stun_servers, pace.stun)),
    );
    let allocating = async {
        match relay {
            Some(relay) => Some(
                timeout(RELAY_PATIENCE, allocate(relay, pace.stagger))
                    .await
                    .unwrap_or_else(|_| Err(io::ErrorKind::TimedOut.into())),
            ),
            None => None,
        }
    };
    let (listening, allocated) = futures::future::join(listening, allocating).await;

    let mut candidates = Vec::new();
    let mut sockets = Vec::new();
    let mut refused = None;
    for (ip, listening) in local_ips.iter().zip(listening) {
        match listening {
            Ok((local, socket, at)) => {
                candidates.extend(at);
                sockets.push((local, socket));
            }
            Err(err) => {
                log::warn!(target: "citadel", "[WebRTC] not listening on {ip}: {err}");
                refused = Some(err);
            }
        }
    }
    let allocation = match allocated {
        Some(Ok(allocation)) => {
            candidates.push(relayed(&allocation)?);
            Some(allocation)
        }
        Some(Err(err)) => {
            log::warn!(target: "citadel", "[WebRTC] no relay ({err}); only direct paths are tried");
            refused = Some(err);
            None
        }
        None => None,
    };
    if candidates.is_empty() {
        return Err(refused.unwrap_or_else(|| io::Error::other("no address to offer the peer")));
    }
    Ok((Paths::new(sockets, allocation), candidates))
}

#[cfg(test)]
#[path = "gather_tests.rs"]
mod tests;
