//! The VPN servers an account's workspace offers it now: the workspace's own server, when that is
//! an exit, and the ones its signed list names (`advertised`). Pure.

use citadel_internal_service_types::vpn::{VpnOfferedServer, VpnServerSource};
use citadel_sdk::vpn::citadel_vpn::{AdvertisedEntry, AdvertisedList, RecordsOffer, ServerOffer};

use super::advertised::{offered, records, states};
use super::consents::Consents;
use super::other_end::OWN_SERVER;

/// As the session's link holds them.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct WorkspaceServers {
    /// What the workspace's server offers of itself, once it is known to be the account's.
    pub(crate) own: Option<ServerOffer>,
    /// The list it signed, as this agent accepted it.
    pub(crate) list: Option<AdvertisedList>,
}

impl WorkspaceServers {
    /// Each by its number, the workspace's own first and then in the admin's order.
    pub(crate) fn cids(&self) -> Vec<u64> {
        let own = self.own.iter().map(|_| OWN_SERVER);
        let listed = self.list.iter().flat_map(|list| &list.entries);
        own.chain(listed.map(|entry| entry.cid)).collect()
    }

    /// What each states of records.
    pub(crate) fn stated(&self) -> impl Iterator<Item = (u64, RecordsOffer)> + '_ {
        let own = self.own.iter().map(|offer| (OWN_SERVER, offer.records));
        let listed = self.list.iter().flat_map(|list| &list.entries);
        own.chain(listed.map(|entry| (entry.cid, entry.records)))
    }

    /// What the list says of `server`.
    pub(crate) fn entry(&self, server: u64) -> Option<&AdvertisedEntry> {
        let entries = &self.list.as_ref()?.entries;
        entries.iter().find(|entry| entry.cid == server)
    }

    /// The rows of "Handled by", in the same order; `server` is the workspace the account's
    /// agreement is held to.
    pub(crate) fn rows(&self, consents: &Consents, server: Option<&str>) -> Vec<VpnOfferedServer> {
        let own = self.own.iter().map(|offer| VpnOfferedServer {
            cid: OWN_SERVER,
            label: offer.label.clone(),
            region: offer.region.clone(),
            source: VpnServerSource::Workspace,
            records: records(consents.records.kept_by(offer.records)),
            states: states(offer.records),
            records_due: consents.records.due(OWN_SERVER, offer.records),
            online: true,
            agreed: false,
            identity: None,
            new_since_agreed: server.is_some_and(|s| consents.new_since_agreed(s, OWN_SERVER)),
        });
        let listed = self.list.iter().flat_map(|l| offered(l, consents, server));
        own.chain(listed).collect()
    }
}

#[cfg(test)]
#[path = "workspace_servers_tests.rs"]
mod tests;
