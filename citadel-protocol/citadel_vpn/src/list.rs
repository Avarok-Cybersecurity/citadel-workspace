//! The list of VPN servers a workspace server advertises to its members (docs/plans/vpn/
//! 03-roles-and-capabilities.md §3.4), signed with the server's ML-DSA-65 identity key. The
//! signature covers exactly the list's bytes as sent, under the identity crate's own domain
//! separation; the key and the check are the caller's ([`crate::accept_list`] takes it injected).

use serde::{Deserialize, Serialize};

/// One advertised node.
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct AdvertisedEntry {
    /// The node's account id.
    pub cid: u64,
    pub label: String,
    pub region: Option<String>,
    /// The node's VPN capability bits, as its own `Hello` stated them to the server.
    pub roles: u32,
    /// `citadel_identity_digest::identity_digest` of the node's identity key: the peer key
    /// exchange must prove this identity.
    pub identity_fingerprint: [u8; 32],
    /// [`ServerOffer::digest`](crate::ServerOffer::digest) of the node's offer.
    pub offer_digest: [u8; 32],
    /// What the node's offer says it keeps, shown before the switch is turned on (07 §7.7). Bound
    /// by `offer_digest`: a node whose own offer says otherwise is refused (`usable_entry`).
    pub records: crate::offer::RecordsOffer,
}

/// What the admin chose to show, in the admin's order (the last tie-break when choosing).
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct AdvertisedList {
    /// `identity_digest` of the workspace server's identity key.
    pub workspace: [u8; 32],
    /// Rises with every list the server issues for the workspace; never falls.
    pub serial: u64,
    /// Unix milliseconds.
    pub issued_ms: u64,
    /// Unix milliseconds. The server re-sends before this.
    pub expires_ms: u64,
    pub entries: Vec<AdvertisedEntry>,
}

/// The list's bytes and the server's detached signature over exactly those bytes. Carried as
/// signed, so a reader verifies before it parses, and parses only what it verified.
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct SignedAdvertisedList {
    pub list_bytes: Vec<u8>,
    pub signature: Vec<u8>,
}

impl AdvertisedList {
    /// The bytes the server signs and sends.
    pub fn encode(&self) -> Vec<u8> {
        bincode::serialize(self).expect("a list always serializes")
    }
}

impl SignedAdvertisedList {
    /// Parses the list. [`crate::accept_list`] calls it only after the signature verified.
    pub(crate) fn parse_list(&self) -> Result<AdvertisedList, String> {
        crate::codec::decode_bounded(&self.list_bytes)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_signed_bytes_are_the_list() {
        let list = AdvertisedList {
            workspace: [1; 32],
            serial: 7,
            issued_ms: 1,
            expires_ms: 2,
            entries: vec![],
        };
        let signed = SignedAdvertisedList {
            list_bytes: list.encode(),
            signature: vec![],
        };
        assert_eq!(signed.parse_list(), Ok(list));
    }
}
