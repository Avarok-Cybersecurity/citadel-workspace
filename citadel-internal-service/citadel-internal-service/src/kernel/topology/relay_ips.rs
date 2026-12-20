//! A relay's IP addresses, resolved by the agent from the host its list gives
//! (`RelayPlace::address`). The agent resolves them, not the page: a browser has no resolver but
//! a third-party DNS-over-HTTPS service, which would learn which relays this device uses.
//!
//! The lookup is behind [`HostResolver`] (SBIO): [`resolve_within`] decides what a lookup's
//! outcome means, and [`SystemResolver`] is the only thing here that touches the network.

use std::future::Future;
use std::io;
use std::net::IpAddr;
use std::pin::Pin;
use std::time::Duration;

/// A lookup in flight.
pub(crate) type Resolving = Pin<Box<dyn Future<Output = io::Result<Vec<IpAddr>>> + Send>>;

/// Resolves a host name to its addresses.
pub(crate) trait HostResolver: Send + Sync {
    fn resolve(&self, host: &str) -> Resolving;
}

/// The operating system's resolver (`getaddrinfo` on native). The in-page agent has none and
/// fails every name (`rt::lookup_host`), which reads as unresolved.
pub(crate) struct SystemResolver;

impl HostResolver for SystemResolver {
    fn resolve(&self, host: &str) -> Resolving {
        // Port 0: only the addresses are wanted, and `lookup_host` takes a host:port.
        let host_port = format!("{host}:0");
        Box::pin(async move {
            let addrs = crate::rt::lookup_host(&host_port).await?;
            Ok(addrs.map(|a| a.ip()).collect())
        })
    }
}

/// How long a lookup may take, and how long its outcome stands before the next.
#[derive(Clone, Copy, Debug)]
pub(crate) struct RelayIpTiming {
    pub(crate) within: Duration,
    pub(crate) resolved_for: Duration,
    /// Shorter than `resolved_for`, so a name that failed once is tried again soon.
    pub(crate) unresolved_for: Duration,
}

/// The agent's timing: a lookup slower than three seconds is abandoned; an answer stands five
/// minutes (relays' addresses change on redeploys, not by the minute), a failure thirty seconds.
pub(crate) const RELAY_IP_TIMING: RelayIpTiming = RelayIpTiming {
    within: Duration::from_secs(3),
    resolved_for: Duration::from_secs(300),
    unresolved_for: Duration::from_secs(30),
};

/// What a lookup came to.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Lookup {
    /// The addresses, IPv4 first, each once.
    Resolved(Vec<String>),
    /// Failed, timed out, or answered with no address.
    Unresolved,
}

/// `host` as an address literal (`203.0.113.7`, `2001:db8::7`, `[2001:db8::7]`): its own
/// address, needing no lookup.
pub(crate) fn literal(host: &str) -> Option<IpAddr> {
    let bare = host
        .strip_prefix('[')
        .and_then(|h| h.strip_suffix(']'))
        .unwrap_or(host);
    bare.parse().ok()
}

/// `ips` as the UI shows them: IPv4 before IPv6, sorted within each, each once.
pub(crate) fn ordered(mut ips: Vec<IpAddr>) -> Vec<String> {
    ips.sort_by_key(|ip| (ip.is_ipv6(), *ip));
    ips.dedup();
    ips.iter().map(IpAddr::to_string).collect()
}

/// Resolves `host` with `resolver`, giving up after `within`. A literal is its own answer.
pub(crate) async fn resolve_within(
    resolver: &dyn HostResolver,
    host: &str,
    within: Duration,
) -> Lookup {
    if let Some(ip) = literal(host) {
        return Lookup::Resolved(ordered(vec![ip]));
    }
    match crate::rt::time::timeout(within, resolver.resolve(host)).await {
        Ok(Ok(ips)) if !ips.is_empty() => Lookup::Resolved(ordered(ips)),
        Ok(Ok(_)) => {
            citadel_sdk::logging::debug!(target: "citadel", "[Topology] {host} resolved to no address");
            Lookup::Unresolved
        }
        Ok(Err(err)) => {
            citadel_sdk::logging::debug!(target: "citadel", "[Topology] resolving {host} failed: {err}");
            Lookup::Unresolved
        }
        Err(_) => {
            citadel_sdk::logging::debug!(target: "citadel", "[Topology] resolving {host} timed out after {within:?}");
            Lookup::Unresolved
        }
    }
}

#[cfg(test)]
#[path = "relay_ips_tests.rs"]
pub(super) mod tests;
