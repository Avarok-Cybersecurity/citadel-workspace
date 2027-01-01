//! Whether a server the workspace lists may be used (docs/plans/vpn/03 §3.4, checks 4 and 5):
//! the key exchange with the node proved the identity its entry names, and the node's own
//! `Hello` to this session says `server`, with the offer the entry's digest names. Pure: the
//! session hands it the list, what the exchange proved and what the node said. A person's server
//! is held to what the account agreed to (`people`), listed or not.

use citadel_internal_service_types::vpn::VpnStopReason;
use citadel_sdk::citadel_negotiation::{Hello, SettingId};
use citadel_sdk::vpn::citadel_vpn::{usable_entry, EntryRefusal, ServerOffer, VpnHelloBody};

use super::my_records::MyRecords;
use super::other_end::OtherEnd;
use super::people::{self, Agreed};
use super::tunnel::ports::NotTaken;
use super::workspace_servers::WorkspaceServers;
use crate::kernel::negotiation::confirms_members;

/// What the node said and proved on this session's connection with it.
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct Heard<'a> {
    /// The identity digest the key exchange proved; `None` when nothing was signed.
    pub(crate) proved: Option<[u8; 32]>,
    /// Its latest `Hello`; `None` until one arrived.
    pub(crate) hello: Option<&'a Hello>,
    /// It is connected and its agent is too old to say one.
    pub(crate) laneless: bool,
}

/// Whether the account may be registered with `server` and connected to it: a workspace's own
/// (`listed_only`) only once the list the session holds names it.
pub(crate) fn may_reach(servers: &WorkspaceServers, listed_only: bool, server: u64) -> bool {
    !listed_only || servers.entry(server).is_some()
}

/// The offer in `hello`, if it carries one.
pub(super) fn offer_in(hello: &Hello) -> Option<ServerOffer> {
    let body = hello.body(SettingId::VPN)?;
    VpnHelloBody::decode(body).ok()?.offer
}

/// Whether `server` may be used. A workspace's own (`person` is `None`) must be on the list the
/// session holds now, and is waited for until it is; a person's must be what the account `agreed`
/// to. Neither is used where nobody can confirm this account to it (07 §7.10): the
/// workspace server (`confirms`) or its own agent is too old. The workspace's own server confirms its
/// members to itself, and its offer is held only once it is known to be the account's (`list_key`).
/// None is used that would keep more of the account's connections than `mine` lets it.
pub(crate) fn vet(
    servers: &WorkspaceServers,
    (person, mine): (Option<&Agreed>, &MyRecords),
    server: u64,
    heard: Heard<'_>,
    confirms: bool,
) -> Result<(), NotTaken> {
    if person.is_none() && OtherEnd::of(server) == OtherEnd::Server {
        let own = servers.own.as_ref().ok_or(NotTaken::NotYet)?;
        return people::keeps_as_agreed(mine, server, own.records);
    }
    if !confirms {
        return Err(NotTaken::Unusable(VpnStopReason::WorkspaceTooOld));
    }
    let older = |hello: &Hello| !confirms_members(Some(hello.protocol));
    if heard.laneless || heard.hello.is_some_and(older) {
        return Err(NotTaken::Unusable(VpnStopReason::ServerTooOld));
    }
    if let Some(agreed) = person {
        people::vet((server, heard), agreed, mine)?;
    }
    let Some(entry) = servers.entry(server) else {
        return person.map(|_| ()).ok_or(NotTaken::NotYet);
    };
    let hello = heard.hello.ok_or(NotTaken::NotYet)?;
    let proved = heard
        .proved
        .ok_or(NotTaken::Unusable(VpnStopReason::ServerChanged))?;
    let offer = offer_in(hello);
    let says_server = hello.vpn_roles().server;
    let refusal = match offer {
        Some(offer) => usable_entry(entry, proved, says_server, &offer).err(),
        None if says_server => Some(EntryRefusal::OfferChanged),
        None => Some(EntryRefusal::NotServer),
    };
    match refusal {
        None => people::keeps_as_agreed(mine, server, entry.records),
        // It says so only to an account the workspace server has confirmed to it, and that may be
        // on its way. One that ends its exit tells the accounts it serves.
        Some(EntryRefusal::NotServer) => Err(NotTaken::NotYet),
        Some(EntryRefusal::IdentityMismatch | EntryRefusal::OfferChanged) => {
            Err(NotTaken::Unusable(VpnStopReason::ServerChanged))
        }
    }
}

#[cfg(test)]
#[path = "usable_tests.rs"]
mod tests;
