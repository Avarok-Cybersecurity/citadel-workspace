//! The list of VPN servers the workspace server advertises (docs/plans/vpn/03 §3.4): the admin's
//! chosen nodes, in the admin's order, narrowed to those whose own `Hello` says `server` with an
//! offer now, signed with the server's ML-DSA-65 identity key under the list's own domain. Each
//! member holding `UseVpn` is sent it in the server's `Hello` on its client-server lane; any other
//! member is sent a `Hello` without it. Pure: the caller reads the policy, the keys and the clock.

use super::live::LiveMembers;
use citadel_identity::{MlDsa65Pk, ServerKey};
use citadel_logging::warn;
use citadel_sdk::citadel_negotiation::frame::MAX_HELLO_BODY_BYTES;
use citadel_sdk::citadel_negotiation::{Hello, SettingId, VpnRoles};
use citadel_sdk::vpn::citadel_vpn::{
    AdvertisedEntry, AdvertisedList, ServerOffer, ServerSays, SignedAdvertisedList, VpnHelloBody,
};
use citadel_workspace_types::workspace_vpn::VpnAdvertisePolicy;
use std::collections::HashMap;
use std::time::Duration;

/// How long a list is good for. The server sends a new one well before (`REISSUE_EVERY`).
pub const LIST_LIFETIME: Duration = Duration::from_secs(24 * 60 * 60);
/// How often the server sends the list again when nothing changed.
pub const REISSUE_EVERY: Duration = Duration::from_secs(12 * 60 * 60);

/// Whether a list issued at `issued_ms` is due to be sent again at `now_ms`.
pub fn reissue_due(issued_ms: Option<u64>, now_ms: u64) -> bool {
    issued_ms
        .is_some_and(|issued| now_ms.saturating_sub(issued) >= REISSUE_EVERY.as_millis() as u64)
}

/// The next list's serial: one above the last, which the server stores beside the policy, and
/// the issue time for its first. Never the clock after that: a clock that once ran ahead and was
/// corrected would otherwise leave every device that saw the high serial refusing later lists.
pub fn next_serial(last: Option<u64>, now_ms: u64) -> u64 {
    last.map_or(now_ms, |last| last.saturating_add(1))
}

/// The advertised nodes that may be listed now, in the admin's order: online, saying `server`
/// with an offer. The caller looks up each one's identity fingerprint.
pub fn listable(policy: &VpnAdvertisePolicy, live: &LiveMembers) -> Vec<u64> {
    policy
        .advertised
        .iter()
        .copied()
        .filter(|cid| live.offering(*cid).is_some())
        .collect()
}

/// The list, given each listable node's identity fingerprint. A node without a published
/// identity cannot be proved by a key exchange, so it is left out.
pub fn build_list(
    listable: &[u64],
    live: &LiveMembers,
    fingerprints: &HashMap<u64, [u8; 32]>,
    workspace: [u8; 32],
    serial: u64,
    now_ms: u64,
) -> AdvertisedList {
    let entries = listable
        .iter()
        .filter_map(|cid| {
            let (roles, offer) = live.offering(*cid)?;
            Some(AdvertisedEntry {
                cid: *cid,
                label: offer.label.clone(),
                region: offer.region.clone(),
                roles: roles.bits().0,
                identity_fingerprint: *fingerprints.get(cid)?,
                offer_digest: offer.digest(),
                records: offer.records,
            })
        })
        .collect();
    AdvertisedList {
        workspace,
        serial,
        issued_ms: now_ms,
        expires_ms: now_ms.saturating_add(LIST_LIFETIME.as_millis() as u64),
        entries,
    }
}

/// `list` as sent: its bytes and the server key's signature over exactly them.
pub fn sign(list: &AdvertisedList, key: &ServerKey) -> SignedAdvertisedList {
    let list_bytes = list.encode();
    let signature = key.sign_vpn_list(&list_bytes);
    SignedAdvertisedList {
        list_bytes,
        signature,
    }
}

/// A signed list and the key that signed it, sent together: a member that pinned no key checks
/// the key against the id this server names at sign-in.
#[derive(Clone, Copy)]
pub struct SentList<'a> {
    pub signed: &'a SignedAdvertisedList,
    pub key: &'a MlDsa65Pk,
}

/// The server's `Hello` to one member holding `UseVpn`: the signed list and, when the server is
/// itself an exit, its own offer with the `SERVER` role, in one body. Any other member is told
/// neither, and hears the server's role as off. What the server `says` to an account that spoke is
/// sent whatever it holds itself (07 §7.10), and the workspace's setting for records with it. A
/// body over the limit is dropped whole where it arrives, so a list too long for one is left out
/// here, and the rest still reaches the member.
pub fn member_hello(
    protocol: u32,
    list: Option<SentList<'_>>,
    own: Option<&ServerOffer>,
    uses_vpn: bool,
    says: Option<ServerSays>,
    workspace_records: Option<bool>,
) -> Hello {
    let hello = Hello::new(protocol, Vec::new());
    let (list, own) = match uses_vpn {
        true => (list, own),
        false => (None, None),
    };
    if list.is_none() && own.is_none() && says.is_none() {
        return hello;
    }
    let body = VpnHelloBody {
        offer: own.cloned(),
        advertised: list.map(|list| list.signed.clone()),
        account: None,
        server: says,
        server_key: list.map(|list| list.key.as_bytes().to_vec()),
        workspace_records,
    };
    let encoded = within_limit(body);
    let roles = VpnRoles {
        relay: false,
        server: own.is_some(),
    };
    hello
        .with_vpn_roles(roles)
        .with_body(SettingId::VPN, encoded)
}

/// `body` as sent, without its list when it would not fit with it.
fn within_limit(body: VpnHelloBody) -> Vec<u8> {
    let whole = body.encode();
    if whole.len() <= MAX_HELLO_BODY_BYTES || body.advertised.is_none() {
        return whole;
    }
    warn!(target: "citadel", "[WorkspaceVpn] the advertised list does not fit in a Hello ({} bytes of {MAX_HELLO_BODY_BYTES}); members are sent none: advertise fewer servers", whole.len());
    VpnHelloBody {
        advertised: None,
        server_key: None,
        ..body
    }
    .encode()
}

#[cfg(test)]
mod tests;
