//! Whether a server the workspace lists may be used (docs/plans/vpn/03 §3.4, checks 4 and 5):
//! the key exchange with the node proved the identity its entry names, and the node's own
//! `Hello` to this session says `server`, with the offer the entry's digest names. Pure: the
//! session hands it the list, what the exchange proved and what the node said.

use citadel_internal_service_types::vpn::VpnStopReason;
use citadel_sdk::citadel_negotiation::{Hello, SettingId};
use citadel_sdk::vpn::citadel_vpn::{usable_entry, AdvertisedList, EntryRefusal, VpnHelloBody};

use super::tunnel::ports::NotTaken;

/// What the node said and proved on this session's connection with it.
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct Heard<'a> {
    /// The identity digest the key exchange proved; `None` when nothing was signed.
    pub(crate) proved: Option<[u8; 32]>,
    /// Its latest `Hello`; `None` until one arrived.
    pub(crate) hello: Option<&'a Hello>,
}

/// Whether `server` may be used. A workspace's own (`listed_only`) must be on the list the session
/// holds now, and is waited for until it is; a person's that the list does not name is not this
/// check's to refuse.
pub(crate) fn vet(
    list: Option<&AdvertisedList>,
    listed_only: bool,
    server: u64,
    heard: Heard<'_>,
) -> Result<(), NotTaken> {
    let Some(entry) = list.and_then(|list| list.entries.iter().find(|e| e.cid == server)) else {
        return match listed_only {
            true => Err(NotTaken::NotYet),
            false => Ok(()),
        };
    };
    let hello = heard.hello.ok_or(NotTaken::NotYet)?;
    let proved = heard
        .proved
        .ok_or(NotTaken::Unusable(VpnStopReason::ServerChanged))?;
    let offer = hello
        .body(SettingId::VPN)
        .and_then(|body| VpnHelloBody::decode(body).ok())
        .and_then(|body| body.offer);
    let says_server = hello.vpn_roles().server;
    let refusal = match offer {
        Some(offer) => usable_entry(entry, proved, says_server, &offer).err(),
        None if says_server => Some(EntryRefusal::OfferChanged),
        None => Some(EntryRefusal::NotServer),
    };
    match refusal {
        None => Ok(()),
        Some(EntryRefusal::NotServer) => Err(NotTaken::Unusable(VpnStopReason::NoLongerOffered)),
        Some(EntryRefusal::IdentityMismatch | EntryRefusal::OfferChanged) => {
            Err(NotTaken::Unusable(VpnStopReason::ServerChanged))
        }
    }
}

#[cfg(test)]
#[path = "usable_tests.rs"]
mod tests;
