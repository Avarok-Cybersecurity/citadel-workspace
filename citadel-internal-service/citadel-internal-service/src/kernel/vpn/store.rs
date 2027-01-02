//! An account's VPN choices, in its own LocalDB bucket under the agent's reserved key, which no
//! window may read or write raw (requests/local_db). An account that never chose has
//! [`VpnSettings::unchosen`]: off, and the kill switch on for when it is turned on.

use citadel_internal_service_types::vpn::{
    VpnFailureReason, VpnSendThrough, VpnServerChoice, VpnSettings,
};
use citadel_sdk::vpn::citadel_vpn::{IpNet, SendThrough};
use citadel_vpn_helper_client::wire::{Ended, Why};

use super::consents::Consents;
use super::untold::Waiting;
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
        if !consents.people.contains_key(&cid) {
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
    let mut settings: VpnSettings = serde_json::from_slice(&bytes)
        .map_err(|why| StoreError::Io(format!("{VPN_KEY} is unreadable: {why}")))?;
    // Saved before there was this choice, when none of Citadel's own traffic went through.
    if settings.include_citadel.is_none() {
        settings.include_citadel = Some(false);
        write(store, &settings).await?;
    }
    Ok(settings)
}

async fn write(store: &dyn ConversationKv, settings: &VpnSettings) -> Result<(), StoreError> {
    let bytes = serde_json::to_vec(settings).map_err(|why| StoreError::Io(why.to_string()))?;
    store.set(VPN_KEY, bytes).await.map_err(StoreError::Io)
}

/// Stores `settings` after checking them against the account's `consents`, and gives what is
/// stored: a choice they do not make stays as it was.
pub(crate) async fn save(
    store: &dyn ConversationKv,
    settings: &VpnSettings,
    consents: &Consents,
) -> Result<VpnSettings, StoreError> {
    check(settings, consents).map_err(StoreError::Refused)?;
    let include_citadel = match settings.include_citadel {
        None => load(store).await?.include_citadel,
        chosen => chosen,
    };
    let settings = VpnSettings {
        include_citadel,
        ..settings.clone()
    };
    write(store, &settings).await?;
    Ok(settings)
}

/// Whether an "off" that is there already is written again. A store that failed to write keeps
/// what it was given in memory, and reads it back.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum OffThere {
    IsSaved,
    MayNotBeSaved,
}

/// Saves that the person turned VPN off, the rest of their choices kept. Never refused.
pub(crate) async fn turn_off(
    store: &dyn ConversationKv,
    there: OffThere,
) -> Result<(), StoreError> {
    let settings = load(store).await?;
    if !settings.enabled && there == OffThere::IsSaved {
        return Ok(());
    }
    let off = VpnSettings {
        enabled: false,
        ..settings
    };
    write(store, &off).await
}

/// The agent's own note that VPN was turned off with no account to save it for: each account
/// that signs in with VPN on is turned off by it, until a person turns VPN on.
const OFF_FOR_ALL: &str = "agent:vpn-off";

/// The end of a tunnel this agent told the person of, or saved, last: whose number, and whether it
/// was the person's own turn-off.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Known {
    pub(crate) tunnel: u64,
    pub(crate) turned_off: bool,
}

impl From<Ended> for Known {
    fn from(ended: Ended) -> Self {
        Self {
            tunnel: ended.tunnel,
            turned_off: ended.why == Why::TurnedOff,
        }
    }
}

const LAST_END: &str = "agent:vpn-last-end";

impl Known {
    fn written(self) -> Vec<u8> {
        let by = if self.turned_off { "person" } else { "helper" };
        format!("{}:{by}", self.tunnel).into_bytes()
    }
}

pub(crate) async fn is_known(agent: &dyn ConversationKv, end: Known) -> Result<bool, StoreError> {
    let last = agent.get(LAST_END).await.map_err(StoreError::Io)?;
    Ok(last == Some(end.written()))
}

/// The end whose notice waits for a listener.
const UNTOLD: &str = "agent:vpn-untold-end";

pub(crate) async fn keep_untold(
    agent: &dyn ConversationKv,
    waiting: &Waiting,
) -> Result<(), StoreError> {
    let bytes = serde_json::to_vec(waiting).map_err(|why| StoreError::Io(why.to_string()))?;
    agent.set(UNTOLD, bytes).await.map_err(StoreError::Io)
}

pub(crate) async fn untold(agent: &dyn ConversationKv) -> Result<Option<Waiting>, StoreError> {
    let Some(bytes) = agent.get(UNTOLD).await.map_err(StoreError::Io)? else {
        return Ok(None);
    };
    let waiting = serde_json::from_slice(&bytes);
    waiting.map_err(|why| StoreError::Io(why.to_string()))
}

/// An end is known from here on, and waits for nobody. The person's own goes with the note that VPN is off, where
/// there is no account to save that for.
pub(crate) async fn know(
    agent: &dyn ConversationKv,
    end: Known,
    off_for_all: bool,
) -> Result<(), StoreError> {
    let mut changes = vec![
        (LAST_END.to_owned(), Some(end.written())),
        (UNTOLD.to_owned(), None),
    ];
    if off_for_all {
        changes.insert(0, (OFF_FOR_ALL.to_owned(), Some(b"1".to_vec())));
    }
    agent.change(changes).await.map_err(StoreError::Io)
}

pub(crate) async fn is_off_for_all(agent: &dyn ConversationKv) -> Result<bool, StoreError> {
    let noted = agent.get(OFF_FOR_ALL).await.map_err(StoreError::Io)?;
    Ok(noted.is_some())
}

/// Whether the note keeps `account`'s VPN off, which is saved as its choice then.
pub(crate) async fn keep_off(
    agent: &dyn ConversationKv,
    account: &dyn ConversationKv,
) -> Result<bool, StoreError> {
    let off = is_off_for_all(agent).await?;
    if off {
        turn_off(account, OffThere::IsSaved).await?;
    }
    Ok(off)
}

/// The account's note that its workspace presented another key: only the person turns its VPN on
/// again, also after a restart and once the known key is back.
const KEY_CHANGED: &str = "agent:vpn-key-changed";

pub(crate) async fn key_changed(account: &dyn ConversationKv) -> Result<(), StoreError> {
    let noted = account.set(KEY_CHANGED, b"1".to_vec()).await;
    noted.map_err(StoreError::Io)
}

pub(crate) async fn is_key_changed(account: &dyn ConversationKv) -> Result<bool, StoreError> {
    let noted = account.get(KEY_CHANGED).await.map_err(StoreError::Io)?;
    Ok(noted.is_some())
}

/// Nothing stands against the account's server any more.
pub(crate) async fn key_is_known(account: &dyn ConversationKv) -> Result<(), StoreError> {
    account.delete(KEY_CHANGED).await.map_err(StoreError::Io)
}

/// A person turned this account's VPN on: no turn-off and no key from before stands against it.
pub(crate) async fn turned_on(
    agent: &dyn ConversationKv,
    account: &dyn ConversationKv,
) -> Result<(), StoreError> {
    key_is_known(account).await?;
    let forgotten = vec![(OFF_FOR_ALL.to_owned(), None), (LAST_END.to_owned(), None)];
    agent.change(forgotten).await.map_err(StoreError::Io)
}

#[cfg(test)]
#[path = "store_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "store_choice_tests.rs"]
mod choice_tests;
