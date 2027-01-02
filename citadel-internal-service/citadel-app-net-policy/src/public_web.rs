//! Any public web site (`net.host.public`), for an app that opens the addresses its user types.
//!
//! Nothing [`decide`](crate::decide) refuses is allowed here: this judges a request as though its
//! host were the one host listed, without `private`, and then refuses more, because the host is
//! whatever the app says and not a name its installer read:
//! - headers that carry a credential or a name of the app's own (`PUBLIC_HEADERS` is the list);
//! - the workspace's own hosts, and every name below one of them;
//! - the member's computer and the networks it is attached to, by address, public ones included:
//!   a home's devices have public IPv6 addresses, and its router lets its own computers at them.

use crate::decide::{decide, decide_redirect};
use crate::ranges::{canonical, within};
use crate::{Allowed, DenyReason, Deployment, Egress, EgressRequest, NetGrant, TargetUrl, Verdict};
use std::net::IpAddr;

/// The request headers an app may set towards a site nobody listed: what a page is fetched with,
/// less whatever says who asks.
pub const PUBLIC_HEADERS: [&str; 11] = [
    "accept",
    "accept-language",
    "cache-control",
    "content-type",
    "if-match",
    "if-modified-since",
    "if-none-match",
    "if-range",
    "pragma",
    "range",
    "user-agent",
];

/// The addresses from `address`'s first `prefix` bits on: one address, or a network.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Network {
    pub address: IpAddr,
    pub prefix: u8,
}

/// What is the workspace's or the member's own, which no app reaches as a public site.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct OwnPlaces {
    /// Lowercase host names, without a port. `*.` in front of one says what is true of each:
    /// every name below it is refused too.
    pub hosts: Vec<String>,
    /// This computer's addresses and the networks they are in.
    pub networks: Vec<Network>,
}

impl OwnPlaces {
    fn has_host(&self, host: &str) -> bool {
        self.hosts.iter().any(|own| {
            let own = own.strip_prefix("*.").unwrap_or(own);
            host.strip_suffix(own)
                .is_some_and(|below| below.is_empty() || below.ends_with('.'))
        })
    }

    fn has_address(&self, address: IpAddr) -> bool {
        self.networks
            .iter()
            .any(|own| within(canonical(address), canonical(own.address), own.prefix))
    }
}

/// Decide `request`, `previous` being the hop it follows and its own number, if it follows one:
/// then everything `decide_redirect` refuses is refused, another host included.
pub fn decide_public(
    request: &EgressRequest<'_>,
    previous: Option<(&Allowed, u8)>,
    resolved: &[IpAddr],
    own: &OwnPlaces,
    deployment: &Deployment,
) -> Verdict {
    let target = match TargetUrl::parse(request.url) {
        Ok(target) => target,
        Err(fault) => return Verdict::Policy(DenyReason::Url(fault)),
    };
    if own.has_host(&target.host) {
        return Verdict::Policy(DenyReason::OwnHost);
    }
    let named = |(name, _): &(String, String)| PUBLIC_HEADERS.contains(&name.as_str());
    if !request.headers.iter().all(named) {
        return Verdict::Policy(DenyReason::Headers);
    }
    let Ok(grant) = NetGrant::new(Egress::Host { private: false }, &[&target.host]) else {
        return Verdict::Policy(DenyReason::NotListed);
    };
    let verdict = match previous {
        None => decide(request, resolved, &grant, deployment),
        Some((from, hop)) => decide_redirect(from, hop, request, resolved, &grant, deployment),
    };
    if let Verdict::Allow(allowed) = &verdict {
        let mut addresses = allowed.connect.iter().map(|socket| socket.ip());
        if let Some(mine) = addresses.find(|address| own.has_address(*address)) {
            return Verdict::Policy(DenyReason::OwnNetwork(mine));
        }
    }
    verdict
}
