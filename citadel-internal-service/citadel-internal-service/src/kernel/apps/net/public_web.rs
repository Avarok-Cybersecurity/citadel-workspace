//! Which rules a request is judged by: those of the hosts its install lists, or those of any
//! public web site. A listed host keeps its own rules (its headers, and the private network where
//! that is allowed) whatever else the install holds, and a site nobody listed never gets them.

use super::authorize::Reach;
use super::ports::Attached;
use citadel_app_net_policy::{
    decide, decide_public, decide_redirect, Allowed, Deployment, Egress, EgressRequest, GrantFault,
    NetGrant, Network, OwnPlaces, TargetUrl, Verdict,
};
use std::net::{IpAddr, SocketAddr};

/// The rules for one request and every redirect it follows, which stay on its host.
pub(super) enum Door<'a> {
    Listed(NetGrant),
    /// What is the workspace's own, as the session knows it, or why it cannot be told.
    PublicWeb(&'a Result<OwnPlaces, String>),
}

/// A door's rules at one hop.
pub(super) enum Rules<'a> {
    Listed(&'a NetGrant),
    PublicWeb(OwnPlaces),
}

impl<'a> Door<'a> {
    pub(super) fn to(
        url: &str,
        reach: &Reach,
        workspace: &'a Result<OwnPlaces, String>,
    ) -> Result<Self, GrantFault> {
        let hosts: Vec<&str> = reach.hosts.iter().map(String::as_str).collect();
        let egress = Egress::Host {
            private: reach.private,
        };
        let listed = NetGrant::new(egress, &hosts);
        if !reach.public {
            return listed.map(Self::Listed);
        }
        let admitted = |grant: &NetGrant| {
            TargetUrl::parse(url).is_ok_and(|target| grant.admits(&target.host, target.port))
        };
        Ok(match listed.ok().filter(admitted) {
            Some(grant) => Self::Listed(grant),
            None => Self::PublicWeb(workspace),
        })
    }

    /// The rules as they stand now: this computer's networks are read at each hop. A public site
    /// has none while anything that is never one is unknown.
    pub(super) fn rules(
        &self,
        deployments: &[Deployment],
        attached: &dyn Attached,
    ) -> Result<Rules<'_>, String> {
        let workspace = match self {
            Self::Listed(grant) => return Ok(Rules::Listed(grant)),
            Self::PublicWeb(workspace) => workspace,
        };
        let mut own = (*workspace).clone()?;
        // Of each page origin the names below it too, which the policy's own rule leaves out.
        own.hosts
            .extend(deployments.iter().map(|d| d.page_origin_host.clone()));
        own.networks.extend(attached.networks()?);
        Ok(Rules::PublicWeb(own))
    }
}

impl Rules<'_> {
    pub(super) fn decide(
        &self,
        request: &EgressRequest<'_>,
        previous: Option<(&Allowed, u8)>,
        resolved: &[IpAddr],
        deployment: &Deployment,
    ) -> Verdict {
        match (self, previous) {
            (Self::PublicWeb(own), _) => {
                decide_public(request, previous, resolved, own, deployment)
            }
            (Self::Listed(grant), None) => decide(request, resolved, grant, deployment),
            (Self::Listed(grant), Some((from, hop))) => {
                decide_redirect(from, hop, request, resolved, grant, deployment)
            }
        }
    }
}

/// The workspace's own places, of a session registered to `host` (`host[:port]`, as typed) at
/// `address`. An account from before the agent kept the host has only the address, which is
/// refused in its stead; with a host it is not, since a hosted workspace shares its address with
/// sites that are nobody's here. Neither being readable is an error: with nothing to refuse, the
/// workspace's own places would pass for public sites.
pub(crate) fn workspace_places(host: Option<&str>, address: &str) -> Result<OwnPlaces, String> {
    let bare = |typed: &str| {
        let host = match typed.strip_prefix('[') {
            Some(v6) => v6.split(']').next().unwrap_or_default(),
            None => typed.split(':').next().unwrap_or_default(),
        };
        host.to_ascii_lowercase()
    };
    let one = |ip: IpAddr| Network {
        address: ip,
        prefix: if ip.is_ipv4() { 32 } else { 128 },
    };
    let named = bare(host.unwrap_or(address));
    let numbered = match host {
        Some(_) => named.parse().ok(),
        None => match address.parse::<SocketAddr>() {
            Ok(at) => Some(at.ip()),
            Err(_) => return Err("the session names neither its host nor an address".into()),
        },
    };
    if named.is_empty() {
        return Err("the session's host is empty".into());
    }
    Ok(OwnPlaces {
        networks: numbered.map(one).into_iter().collect(),
        hosts: vec![named],
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_workspace_is_its_host_or_else_its_address() {
        let named = workspace_places(Some("Chat.Acme.example:12349"), "104.16.1.2:443").unwrap();
        assert_eq!(named.hosts, ["chat.acme.example"]);
        assert_eq!(named.networks, []);
        for (host, address, ip) in [
            (None, "104.16.1.2:443", "104.16.1.2"),
            (None, "[2606:4700::1]:443", "2606:4700::1"),
            (Some("104.16.1.3:12349"), "104.16.1.3:12349", "104.16.1.3"),
            (Some("[2606:4700::2]"), "[2606:4700::2]:443", "2606:4700::2"),
        ] {
            let networks = workspace_places(host, address).unwrap().networks;
            let addresses: Vec<IpAddr> = networks.iter().map(|n| n.address).collect();
            assert_eq!(addresses, [ip.parse::<IpAddr>().unwrap()], "{address}");
        }
    }

    #[test]
    fn a_workspace_that_cannot_be_told_has_no_places_rather_than_none_to_refuse() {
        for (host, address) in [
            (None, ""),
            (None, "chat.acme.example:12349"),
            (None, "104.16.1.2"),
            (Some(""), "104.16.1.2:443"),
            (Some(":12349"), "104.16.1.2:443"),
        ] {
            assert!(
                workspace_places(host, address).is_err(),
                "{host:?} {address}"
            );
        }
    }
}
