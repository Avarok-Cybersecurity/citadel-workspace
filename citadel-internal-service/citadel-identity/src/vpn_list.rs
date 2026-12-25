//! The VPN advertised list's signature (docs/plans/vpn/03-roles-and-capabilities.md §3.4): one
//! more purpose of the workspace server's identity key, under its own domain, so no list
//! signature is a signature in any other role of that key, and none of theirs is a list's.
//!
//! ```text
//! sig = ML-DSA-65.Sign(sk_server, "citadel-vpn-advertised-list-v1" ‖ 0x00 ‖ list_bytes)
//! ```
//!
//! The bytes are the list exactly as sent (`citadel_vpn::AdvertisedList::encode`); this crate
//! never parses them, and a reader verifies before it parses (`citadel_vpn::accept_list`, handed
//! [`verify_vpn_list`]).

use crate::codec::domain_separated;
use crate::keys::{verify, MlDsa65Pk, SignatureError};
use crate::server::ServerKey;

pub const VPN_LIST_DOMAIN: &[u8] = b"citadel-vpn-advertised-list-v1";

/// The signed message for a list's bytes.
pub fn vpn_list_message(list_bytes: &[u8]) -> Vec<u8> {
    domain_separated(VPN_LIST_DOMAIN, list_bytes)
}

impl ServerKey {
    /// The server's signature over the advertised list it sends its members.
    pub fn sign_vpn_list(&self, list_bytes: &[u8]) -> Vec<u8> {
        self.signer.sign(&vpn_list_message(list_bytes))
    }
}

/// Accepts only the pinned server key's list signature over exactly these bytes.
pub fn verify_vpn_list(
    pk: &MlDsa65Pk,
    list_bytes: &[u8],
    signature: &[u8],
) -> Result<(), SignatureError> {
    verify(pk, &vpn_list_message(list_bytes), signature)
}
