//! One document, followed through its redirects: each hop decided, resolved, decided again
//! and pinned.

use super::text::request_url;
use crate::kernel::apps::net::ports::{NetPorts, PinnedRequest, Upstream};
use citadel_app_net_policy::{
    decide, Allowed, DenyReason, Deployment, Egress, EgressRequest, NetGrant, TargetUrl, Verdict,
    MAX_REDIRECTS,
};
use std::net::IpAddr;

const REDIRECT_STATUSES: [u16; 5] = [301, 302, 303, 307, 308];

/// What a site is told: what kind of document is wanted, and that a preview is being made.
/// Nothing names the member, the agent or the workspace.
const USER_AGENT: &str = "Mozilla/5.0 (compatible; LinkPreview/1.0)";

/// No preview, for whatever reason; which one is never said.
#[derive(Debug, PartialEq, Eq)]
pub(super) struct Refused;

/// An answered document, and where it was finally found.
pub(super) struct Found {
    pub at: Allowed,
    pub upstream: Upstream,
}

/// The network as a preview may use it.
pub(super) struct Reach {
    pub deployments: Vec<Deployment>,
    /// Refused on every address, as the policy refuses its own `AGENT_PORT`.
    pub agent_port: u16,
    pub ports: NetPorts,
}

impl Reach {
    /// `url`, redirects followed (to any public https host: the policy's same-host rule is
    /// for an app's credentials, and a preview has none), once it answers 200.
    pub(super) async fn open(&self, url: &str, accept: &str) -> Result<Found, Refused> {
        let mut url = url.to_string();
        for _ in 0..=MAX_REDIRECTS {
            let headers = vec![
                ("accept".to_string(), accept.to_string()),
                ("user-agent".to_string(), USER_AGENT.to_string()),
            ];
            let at = self.check(&url, &headers).await?;
            let pinned = PinnedRequest {
                method: "GET".to_string(),
                url: format!(
                    "https://{}:{}{}",
                    at.target.host, at.target.port, at.target.path_and_query
                ),
                host: at.target.host.clone(),
                connect: at.connect.clone(),
                headers,
                body: Vec::new(),
            };
            let upstream = self
                .ports
                .connector
                .open(pinned)
                .await
                .map_err(|_| Refused)?;
            if REDIRECT_STATUSES.contains(&upstream.head.status) {
                let location = upstream.head.header("location").ok_or(Refused)?;
                url = request_url(&at, location);
                continue;
            }
            // An encoding nobody asked for would have to be decompressed to be read.
            let plain = upstream
                .head
                .header("content-encoding")
                .is_none_or(|encoding| encoding.eq_ignore_ascii_case("identity"));
            return (upstream.head.status == 200 && plain)
                .then_some(Found { at, upstream })
                .ok_or(Refused);
        }
        Err(Refused)
    }

    /// Decide before resolving, then resolve and decide every address.
    async fn check(&self, url: &str, headers: &[(String, String)]) -> Result<Allowed, Refused> {
        let target = TargetUrl::parse(url).map_err(|_| Refused)?;
        if target.port == self.agent_port {
            return Err(Refused);
        }
        let grant =
            NetGrant::new(Egress::Host { private: false }, &[&target.host]).map_err(|_| Refused)?;
        match self.decide_all(url, headers, &[], &grant) {
            Verdict::Allow(allowed) => return Ok(allowed),
            Verdict::Policy(DenyReason::NoAddress) => {}
            Verdict::Policy(_) => return Err(Refused),
        }
        let lookup = self.ports.resolver.resolve(&target.host, target.port);
        let resolved = lookup.await.map_err(|_| Refused)?;
        match self.decide_all(url, headers, &resolved, &grant) {
            Verdict::Allow(allowed) => Ok(allowed),
            Verdict::Policy(_) => Err(Refused),
        }
    }

    /// Allowed only if every deployment this agent serves allows it.
    fn decide_all(
        &self,
        url: &str,
        headers: &[(String, String)],
        resolved: &[IpAddr],
        grant: &NetGrant,
    ) -> Verdict {
        let request = EgressRequest {
            method: "GET",
            url,
            headers,
            body_len: 0,
        };
        let mut verdict = Verdict::Policy(DenyReason::NoAddress);
        for deployment in &self.deployments {
            verdict = decide(&request, resolved, grant, deployment);
            if !verdict.is_allowed() {
                return verdict;
            }
        }
        verdict
    }
}
