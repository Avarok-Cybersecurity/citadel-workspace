//! What an account agreed to, written only by the agent (a window asks with `VpnAct`): the
//! servers of its workspace, bound to the server identity the agent holds for it and to the
//! servers it was shown when it agreed; and each person whose server it agreed to use.
//!
//! A different server identity is not the workspace the account agreed to: its agreement reads
//! as absent, never carried over (11, threat 3).

use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

use super::my_records::MyRecords;
use super::people::Terms;
use super::store::StoreError;
use crate::kernel::conversations::kv::ConversationKv;

pub(crate) const CONSENTS_KEY: &str = "agent:vpn-consents";

/// The workspace agreement: to whom, and what it covered.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
pub(crate) struct WorkspaceAgreement {
    /// The workspace server's identity as the agent holds it when the account agreed.
    pub(crate) server: String,
    /// The workspace's VPN servers when it agreed, and each acknowledged since.
    pub(crate) servers: BTreeSet<u64>,
}

#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct Consents {
    pub(crate) workspace: Option<WorkspaceAgreement>,
    /// Each person whose server it agreed to use, and the terms it agreed to.
    pub(crate) people: BTreeMap<u64, Terms>,
    /// What it lets the servers it uses keep of it; saved without, it never chose.
    #[serde(default)]
    pub(crate) records: MyRecords,
}

impl Consents {
    /// The agreement, if it is to the server the agent holds now.
    pub(crate) fn workspace_for(&self, server: &str) -> Option<&WorkspaceAgreement> {
        self.workspace.as_ref().filter(|a| a.server == server)
    }

    /// Whether `cid`, a VPN server of the workspace, came after the account agreed.
    pub(crate) fn new_since_agreed(&self, server: &str, cid: u64) -> bool {
        self.workspace_for(server)
            .is_some_and(|agreement| !agreement.servers.contains(&cid))
    }

    /// Whether the account agreed to person `cid`'s server as it is offered `now`.
    pub(crate) fn covers(&self, cid: u64, now: &Terms) -> bool {
        self.people.get(&cid).is_some_and(|terms| terms.cover(now))
    }
}

/// Agrees to the workspace whose server is `server`, covering the servers it was `shown`.
pub(crate) fn agree_workspace(mut consents: Consents, server: &str, shown: &[u64]) -> Consents {
    consents.workspace = Some(WorkspaceAgreement {
        server: server.to_string(),
        servers: shown.iter().copied().collect(),
    });
    consents
}

pub(crate) fn withdraw_workspace(mut consents: Consents) -> Consents {
    consents.workspace = None;
    consents
}

/// `cid` may now be picked automatically; `None` without an agreement to `server`.
pub(crate) fn acknowledge(mut consents: Consents, server: &str, cid: u64) -> Option<Consents> {
    consents
        .workspace
        .as_mut()
        .filter(|a| a.server == server)?
        .servers
        .insert(cid);
    Some(consents)
}

pub(crate) fn agree_person(mut consents: Consents, cid: u64, terms: Terms) -> Consents {
    consents.people.insert(cid, terms);
    consents
}

pub(crate) fn withdraw_person(mut consents: Consents, cid: u64) -> Consents {
    consents.people.remove(&cid);
    consents
}

/// The account's consents; none for one that never agreed. A record this build cannot read is
/// an error, never read as none.
pub(crate) async fn load(store: &dyn ConversationKv) -> Result<Consents, StoreError> {
    let Some(bytes) = store.get(CONSENTS_KEY).await.map_err(StoreError::Io)? else {
        return Ok(Consents::default());
    };
    serde_json::from_slice(&bytes)
        .map_err(|why| StoreError::Io(format!("{CONSENTS_KEY} is unreadable: {why}")))
}

pub(crate) async fn save(
    store: &dyn ConversationKv,
    consents: &Consents,
) -> Result<(), StoreError> {
    let bytes = serde_json::to_vec(consents).map_err(|why| StoreError::Io(why.to_string()))?;
    store.set(CONSENTS_KEY, bytes).await.map_err(StoreError::Io)
}

#[cfg(test)]
#[path = "consents_tests.rs"]
mod tests;
