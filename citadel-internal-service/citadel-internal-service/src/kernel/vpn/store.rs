//! An account's VPN choices, in its own LocalDB bucket under the agent's reserved key, which no
//! window may read or write raw (requests/local_db). An account that never chose has
//! [`VpnSettings::unchosen`]: off, and the kill switch on for when it is turned on.

use citadel_internal_service_types::vpn::{
    VpnFailureReason, VpnSendThrough, VpnServerChoice, VpnSettings,
};
use citadel_sdk::vpn::citadel_vpn::{IpNet, SendThrough};

use super::consents::Consents;
use crate::kernel::apps::settings::AGENT_KEY_PREFIX;
use crate::kernel::conversations::kv::ConversationKv;

pub(crate) const VPN_KEY: &str = "agent:vpn";
const _: () = assert!(VPN_KEY.len() > AGENT_KEY_PREFIX.len());

/// Why the store could not answer.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum StoreError {
    /// The settings themselves are refused.
    Refused(VpnFailureReason),
    /// The store failed, or holds what this build cannot read.
    Io(String),
}

/// Whether `settings` may be stored: every network is `addr/prefix` with its host bits zero, and
/// a person is chosen only with this account's consent to them.
pub(crate) fn check(settings: &VpnSettings, consents: &Consents) -> Result<(), VpnFailureReason> {
    send_through(&settings.send_through)?;
    if let VpnServerChoice::Person { cid } = settings.server {
        if !consents.people.contains(&cid) {
            return Err(VpnFailureReason::NoConsent);
        }
    }
    Ok(())
}

/// What `chosen` sends through the tunnel: every network chosen, each `addr/prefix` with its host
/// bits zero (`IpNet`'s rule), and at least one. The one rule both storing and starting follow.
pub(crate) fn send_through(chosen: &VpnSendThrough) -> Result<SendThrough, VpnFailureReason> {
    match chosen {
        VpnSendThrough::All => Ok(SendThrough::All),
        VpnSendThrough::OnlyNetworks(networks) if networks.is_empty() => {
            Err(VpnFailureReason::BadNetwork)
        }
        VpnSendThrough::OnlyNetworks(networks) => networks
            .iter()
            .map(|net| IpNet::new(net.addr, net.prefix).map_err(|_| VpnFailureReason::BadNetwork))
            .collect::<Result<_, _>>()
            .map(SendThrough::OnlyNetworks),
    }
}

/// The account's choices. A stored value this build cannot read is an error, never a silent
/// default: it could turn the kill switch off without the member knowing. A person chosen before
/// the account withdrew its consent to them stays stored and is refused when the tunnel starts.
pub(crate) async fn load(store: &dyn ConversationKv) -> Result<VpnSettings, StoreError> {
    let Some(bytes) = store.get(VPN_KEY).await.map_err(StoreError::Io)? else {
        return Ok(VpnSettings::unchosen());
    };
    serde_json::from_slice(&bytes)
        .map_err(|why| StoreError::Io(format!("{VPN_KEY} is unreadable: {why}")))
}

/// Stores `settings` after checking them against the account's `consents`.
pub(crate) async fn save(
    store: &dyn ConversationKv,
    settings: &VpnSettings,
    consents: &Consents,
) -> Result<(), StoreError> {
    check(settings, consents).map_err(StoreError::Refused)?;
    let bytes = serde_json::to_vec(settings).map_err(|why| StoreError::Io(why.to_string()))?;
    store.set(VPN_KEY, bytes).await.map_err(StoreError::Io)
}

#[cfg(test)]
#[path = "store_tests.rs"]
mod tests;
