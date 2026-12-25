//! The client's checks on the workspace server's advertised list (docs/plans/vpn/
//! 03-roles-and-capabilities.md §3.4), each with its own refusal. The signature check is the
//! caller's: it owns the pinned key and the identity crate's domain-separated verify. Only bytes
//! that verified are decoded.

use crate::list::{AdvertisedEntry, AdvertisedList, SignedAdvertisedList};
use crate::offer::ServerOffer;

/// Why a list, or an entry of it, was refused.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ListRefusal {
    BadSignature,
    /// Verified, but not a list this build can read.
    Unreadable(String),
    /// Lower than the last serial accepted for this workspace on this device: a replay.
    OldSerial {
        got: u64,
        last: u64,
    },
    Expired {
        expires_ms: u64,
        now_ms: u64,
    },
    /// Signed by this workspace's key, but naming another workspace.
    OtherWorkspace,
}

/// Why one entry may not be used. "This server's details changed. Ask your workspace admin."
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum EntryRefusal {
    /// The peer key exchange proved another identity than the entry names.
    IdentityMismatch,
    /// The node's own `Hello` does not say `server`.
    NotServer,
    /// The node's offer differs from what the admin's list names.
    OfferChanged,
}

/// Accepts `signed` if `sig_ok(list_bytes, signature)` holds, the list names `workspace`, its
/// serial is not below `last_serial`, and it has not expired at `now_ms`.
pub fn accept_list(
    signed: &SignedAdvertisedList,
    workspace: [u8; 32],
    last_serial: Option<u64>,
    now_ms: u64,
    sig_ok: impl FnOnce(&[u8], &[u8]) -> bool,
) -> Result<AdvertisedList, ListRefusal> {
    if !sig_ok(&signed.list_bytes, &signed.signature) {
        return Err(ListRefusal::BadSignature);
    }
    let list = signed.parse_list().map_err(ListRefusal::Unreadable)?;
    if list.workspace != workspace {
        return Err(ListRefusal::OtherWorkspace);
    }
    if let Some(last) = last_serial.filter(|last| list.serial < *last) {
        return Err(ListRefusal::OldSerial {
            got: list.serial,
            last,
        });
    }
    if now_ms >= list.expires_ms {
        return Err(ListRefusal::Expired {
            expires_ms: list.expires_ms,
            now_ms,
        });
    }
    Ok(list)
}

/// Whether `entry` may be used, given what the key exchange with the node proved
/// (`identity_digest` of its key), whether its own `Hello` says `server`, and its own offer.
pub fn usable_entry(
    entry: &AdvertisedEntry,
    proved_identity: [u8; 32],
    says_server: bool,
    offer: &ServerOffer,
) -> Result<(), EntryRefusal> {
    if entry.identity_fingerprint != proved_identity {
        return Err(EntryRefusal::IdentityMismatch);
    }
    if !says_server {
        return Err(EntryRefusal::NotServer);
    }
    match entry.offer_digest == offer.digest() {
        true => Ok(()),
        false => Err(EntryRefusal::OfferChanged),
    }
}
