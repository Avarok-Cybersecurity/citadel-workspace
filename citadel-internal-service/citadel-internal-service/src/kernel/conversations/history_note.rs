//! Word of whose messages the installed agent keeps, for the one inside a page.
//!
//! The two cannot read each other's stores. So the installed agent writes, in the account's own
//! values -- which a page's mirror carries to the browser with the account -- the peers it holds
//! conversations with. When it stops and the in-page agent has the account, that agent says so
//! about each of them instead of showing a conversation as if it had begun today.

use super::engine::{store, Engine};
use super::io::ConversationIo;
use super::kv::{ConversationKv, KvResult};
use citadel_internal_service_types::{EarlierMessages, LeaseHolder};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

/// In the account's own values; `agent:` keys are refused to windows (requests/local_db).
pub(crate) const NOTE: &str = "agent:conversations_held";

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Default)]
pub(crate) struct Note {
    /// The peers; `None`: an installed agent from before this note had the account, and did not
    /// say.
    pub peers: Option<BTreeSet<u64>>,
}

impl Note {
    pub(crate) fn about(&self, peer: u64) -> EarlierMessages {
        match &self.peers {
            None => EarlierMessages::MaybeWithInstalledAgent,
            Some(peers) if peers.contains(&peer) => EarlierMessages::WithInstalledAgent,
            Some(_) => EarlierMessages::AllHere,
        }
    }
}

async fn read(kv: &dyn ConversationKv) -> KvResult<Option<Note>> {
    match kv.get(NOTE).await? {
        Some(bytes) => serde_json::from_slice(&bytes)
            .map(Some)
            .map_err(|e| e.to_string()),
        None => Ok(None),
    }
}

async fn write(kv: &dyn ConversationKv, note: &Note) -> KvResult<()> {
    let bytes = serde_json::to_vec(note).map_err(|e| e.to_string())?;
    kv.set(NOTE, bytes).await
}

/// The browser takes `account`'s place over from the installed agent: one that left no note is
/// from before there was any, and what it holds is not known.
pub(crate) async fn taken_over(account: &dyn ConversationKv) -> KvResult<()> {
    match read(account).await? {
        Some(_) => Ok(()),
        None => write(account, &Note::default()).await,
    }
}

impl Engine {
    /// The installed agent brings the account's note up to what it holds; the in-page one, which
    /// only reads it, does nothing.
    pub(crate) async fn note_history(&self, io: &dyn ConversationIo, cid: u64) -> KvResult<()> {
        if io.me() != LeaseHolder::InstalledAgent {
            return Ok(());
        }
        let _alone = self.noting.lock().await;
        let held = store(io, cid).list().await?;
        let note = Note {
            peers: Some(
                held.into_iter()
                    .filter(|m| m.total_message_count > 0.0)
                    .map(|m| m.peer_cid)
                    .collect(),
            ),
        };
        let account = io.account_kv(cid);
        match read(account.as_ref()).await? {
            Some(now) if now == note => Ok(()),
            _ => write(account.as_ref(), &note).await,
        }
    }

    /// What the installed agent holds of `cid`'s conversations, as the in-page agent knows it.
    pub(crate) async fn held_elsewhere(
        &self,
        io: &dyn ConversationIo,
        cid: u64,
    ) -> KvResult<Option<Note>> {
        match io.me() {
            LeaseHolder::InstalledAgent => Ok(None),
            LeaseHolder::InPageAgent => read(io.account_kv(cid).as_ref()).await,
        }
    }

    /// The peers whose conversations have messages with the installed agent, as far as it said.
    pub(crate) async fn peers_elsewhere(
        &self,
        io: &dyn ConversationIo,
        cid: u64,
    ) -> KvResult<Vec<u64>> {
        let note = self.held_elsewhere(io, cid).await?;
        let mut peers = Vec::new();
        for peer in note.and_then(|note| note.peers).unwrap_or_default() {
            if self.earlier(io, cid, peer).await? != EarlierMessages::AllHere {
                peers.push(peer);
            }
        }
        Ok(peers)
    }

    /// Whether messages of the conversation with `peer` are with the installed agent. Not those of
    /// one cleared since: they are deleted there when the two are brought together.
    pub(crate) async fn earlier(
        &self,
        io: &dyn ConversationIo,
        cid: u64,
        peer: u64,
    ) -> KvResult<EarlierMessages> {
        let Some(note) = self.held_elsewhere(io, cid).await? else {
            return Ok(EarlierMessages::AllHere);
        };
        if store(io, cid)
            .load_changes(peer)
            .await?
            .cleared_at
            .is_some()
        {
            return Ok(EarlierMessages::AllHere);
        }
        Ok(note.about(peer))
    }
}
