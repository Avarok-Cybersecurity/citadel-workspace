//! The local NAT, identified once per network instead of once per hole punch.
//!
//! Identifying the NAT costs three STUN round trips and an external-IP lookup (up to
//! `IDENTIFY_TIMEOUT`), and its answer is a fact about the host's network, not about one punch.
//! A punch reuses the last identification while the network it was made on is still the one the
//! host is on and it is younger than [`NAT_CACHE_TTL`]. The network is told by the host's
//! internal IPv4 address (a routing lookup: no packet leaves the host) and the STUN servers asked.
//!
//! A failed identification is never kept, and after a punch that fails the next one identifies
//! afresh: a stale answer costs at most one failed punch. Behind a tunnel or a block nobody may be
//! asked, so there the last answer for the same network serves until one can be had.

use crate::nat_identification::NatType;
use crate::stun_servers::StunServers;
use citadel_io::time::Instant;
use std::net::IpAddr;
use std::sync::Mutex;
use std::time::Duration;

/// How long an identification is reused on an unchanged network.
pub const NAT_CACHE_TTL: Duration = Duration::from_secs(120);

/// The network an identification was made on.
#[derive(Clone, PartialEq, Eq)]
pub struct NetworkKey {
    internal_ip: IpAddr,
    stun_servers: StunServers,
}

impl NetworkKey {
    pub fn new(internal_ip: IpAddr, stun_servers: StunServers) -> Self {
        Self {
            internal_ip,
            stun_servers,
        }
    }

    /// The network the host is on now; `None` with no IPv4 route, when nothing is reused.
    pub async fn current(stun_servers: &StunServers) -> Option<Self> {
        let internal_ip = async_ip::get_internal_ipv4().await?;
        Some(Self::new(internal_ip, stun_servers.clone()))
    }
}

struct Identified {
    network: NetworkKey,
    nat: NatType,
    at: Instant,
    /// A punch that used it failed.
    doubted: bool,
}

/// One kept identification.
pub struct NatCache {
    ttl: Duration,
    kept: Mutex<Option<Identified>>,
}

/// The host's.
pub static LOCAL_NAT: NatCache = NatCache::new(NAT_CACHE_TTL);

impl NatCache {
    pub const fn new(ttl: Duration) -> Self {
        Self {
            ttl,
            kept: Mutex::new(None),
        }
    }

    /// The identification made on `network` within the TTL before `now`.
    pub fn get(&self, network: &NetworkKey, now: Instant) -> Option<NatType> {
        let kept = self
            .kept
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        kept.as_ref()
            .filter(|kept| &kept.network == network && !kept.doubted)
            .filter(|kept| now.saturating_duration_since(kept.at) < self.ttl)
            .map(|kept| kept.nat.clone())
    }

    pub fn put(&self, network: NetworkKey, nat: NatType, now: Instant) {
        *self
            .kept
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner()) = Some(Identified {
            network,
            nat,
            at: now,
            doubted: false,
        });
    }

    /// What was last identified on `network`, however long ago.
    fn last_known(&self, network: &NetworkKey) -> Option<NatType> {
        let kept = self
            .kept
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        kept.as_ref()
            .filter(|kept| &kept.network == network)
            .map(|kept| kept.nat.clone())
    }

    pub fn invalidate(&self) {
        let mut kept = self
            .kept
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if let Some(kept) = kept.as_mut() {
            kept.doubted = true;
        }
    }

    /// The kept identification for `network`, or `identify`'s answer, kept when it succeeded.
    /// Where it fails while the machine is `restricted` to a tunnel, what the network was last
    /// identified as.
    pub async fn get_or_identify<E>(
        &self,
        network: Option<NetworkKey>,
        identify: impl std::future::Future<Output = Result<NatType, E>>,
        restricted: impl FnOnce() -> bool,
    ) -> Result<NatType, E> {
        if let Some(nat) = network.as_ref().and_then(|n| self.get(n, Instant::now())) {
            log::trace!(target: "citadel", "[NAT] Reusing this network's identification");
            return Ok(nat);
        }
        let identified = identify.await;
        if let (Some(network), Ok(nat)) = (&network, &identified) {
            self.put(network.clone(), nat.clone(), Instant::now());
        }
        match &network {
            Some(network) if identified.is_err() && restricted() => {
                self.last_known(network).map_or(identified, Ok)
            }
            _ => identified,
        }
    }
}

#[cfg(test)]
#[path = "nat_cache_tests.rs"]
mod tests;
