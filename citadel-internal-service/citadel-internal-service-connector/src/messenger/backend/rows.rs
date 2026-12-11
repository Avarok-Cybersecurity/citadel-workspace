//! The queues' I/O: one LocalDB row per message (format in `queue_row.rs`).
//!
//! Listing is one `LocalDBGetAllKV`, filtered to the queue's row prefix. A
//! legacy one-blob queue found there is migrated to rows first, once.

use super::{write_outcome, CitadelWorkspaceBackend};
use crate::messenger::backend_channel::BackendChannel;
use crate::messenger::{queue_row, sleep_internal, stored_map, PeerAddress, WrappedMessage};
use citadel_internal_service_types::{InternalServiceRequest, InternalServiceResponse};
use intersession_layer_messaging::{platform_timestamp_millis, BackendError, QueueKind, Queued};
use std::collections::HashMap;
use std::time::Duration;
use uuid::Uuid;

type Result<T> = std::result::Result<T, BackendError<WrappedMessage>>;

fn storage(what: String) -> BackendError<WrappedMessage> {
    BackendError::StorageError(what)
}

impl<C: BackendChannel> CitadelWorkspaceBackend<C> {
    /// Every row of `queue`, oldest message first within each peer.
    ///
    /// A read with no answer is an error, never an empty queue: an empty queue
    /// read on a slow answer once replaced a whole pending queue.
    pub(super) async fn list(&self, queue: QueueKind) -> Result<Vec<Queued<WrappedMessage>>> {
        let mut all = self.all_keys_retrying_until_connected().await?;
        if all.contains_key(&queue_row::legacy_key(queue, self.cid)) {
            all = self.migrate_legacy(queue).await?;
        }
        let prefix = queue_row::row_prefix(queue, self.cid);
        let mut rows = Vec::new();
        for (key, bytes) in all.into_iter().filter(|(k, _)| k.starts_with(&prefix)) {
            match queue_row::decode(&bytes) {
                Ok(row) => rows.push(row),
                Err(why) => self.quarantine(queue, key, bytes, &why).await?,
            }
        }
        rows.sort_by_key(|r| {
            (
                r.message.source_id,
                r.message.destination_id,
                r.message.message_id,
            )
        });
        Ok(rows)
    }

    /// Before the account's session is up the agent answers "no connection";
    /// that is a wait, not an empty queue and not a failure.
    async fn all_keys_retrying_until_connected(&self) -> Result<HashMap<String, Vec<u8>>> {
        loop {
            match self.all_keys().await {
                Err(e)
                    if format!("{e:?}").contains("Server connection not found")
                        || format!("{e:?}").contains("Failed to deliver message") =>
                {
                    citadel_logging::warn!(target: "citadel", "[ILM-STORE] account {} has no connection yet; reading its queues again in 5s", self.cid);
                    sleep_internal(Duration::from_millis(5000)).await;
                }
                other => return other,
            }
        }
    }

    async fn all_keys(&self) -> Result<HashMap<String, Vec<u8>>> {
        let request_id = Uuid::new_v4();
        let request = InternalServiceRequest::LocalDBGetAllKV {
            request_id,
            cid: self.cid,
            peer_cid: None,
        };
        match self.request(request, request_id).await? {
            InternalServiceResponse::LocalDBGetAllKVSuccess(success) => Ok(success.map),
            InternalServiceResponse::LocalDBGetAllKVFailure(failure) => Err(storage(format!(
                "Listing the store for get_all_kv: {}",
                failure.message
            ))),
            other => Err(storage(format!(
                "Unexpected answer listing the store: {other:?}"
            ))),
        }
    }

    pub(super) async fn put_row(&self, queue: QueueKind, message: WrappedMessage) -> Result<()> {
        let peer = match queue {
            QueueKind::Outbound => message.destination_id,
            QueueKind::Inbound => message.source_id,
        };
        let key = queue_row::row_key(queue, self.cid, peer, message.message_id);
        let row = Queued {
            message,
            queued_at_ms: platform_timestamp_millis(),
        };
        let value =
            queue_row::encode(&row).map_err(|why| storage(format!("Encoding {key}: {why}")))?;
        self.set_keys(vec![(key, value)]).await
    }

    pub(super) async fn delete_rows(
        &self,
        queue: QueueKind,
        peer: PeerAddress,
        ids: &[u64],
    ) -> Result<()> {
        let keys = ids
            .iter()
            .map(|id| queue_row::row_key(queue, self.cid, peer, *id))
            .collect();
        self.delete_keys(keys).await
    }

    /// Full keys (no `-{cid}` suffix added), one batch, every write confirmed.
    pub(super) async fn set_keys(&self, entries: Vec<(String, Vec<u8>)>) -> Result<()> {
        let keys: Vec<String> = entries.iter().map(|(k, _)| k.clone()).collect();
        let requests = entries
            .into_iter()
            .map(|(key, value)| InternalServiceRequest::LocalDBSetKV {
                request_id: Uuid::new_v4(),
                cid: self.cid,
                peer_cid: None,
                key,
                value,
            })
            .collect();
        let responses = self.answers_for(requests, &keys).await?;
        for (key, response) in keys.iter().zip(responses) {
            write_outcome(response, key)?;
        }
        Ok(())
    }

    /// Deleting a key that is not there succeeds: the row is gone either way.
    pub(super) async fn delete_keys(&self, keys: Vec<String>) -> Result<()> {
        let requests = keys
            .iter()
            .map(|key| InternalServiceRequest::LocalDBDeleteKV {
                request_id: Uuid::new_v4(),
                cid: self.cid,
                peer_cid: None,
                key: key.clone(),
            })
            .collect();
        let responses = self.answers_for(requests, &keys).await?;
        for (key, response) in keys.iter().zip(responses) {
            if !matches!(response, InternalServiceResponse::LocalDBDeleteKVSuccess(_)) {
                return Err(storage(format!(
                    "Deleting {key} was refused or failed: {response:?}"
                )));
            }
        }
        Ok(())
    }

    /// One answer per request, in order, or an error: a short batch would
    /// attribute every answer after the gap to the wrong key.
    async fn answers_for(
        &self,
        requests: Vec<InternalServiceRequest>,
        keys: &[String],
    ) -> Result<Vec<InternalServiceResponse>> {
        let responses = self.send_batched(requests).await?;
        if responses.len() != keys.len() {
            return Err(storage(format!(
                "Batch of {} got {} answers (first key {:?})",
                keys.len(),
                responses.len(),
                keys.first()
            )));
        }
        Ok(responses)
    }

    /// Explode an older agent's one-blob queue into rows, then delete the blob.
    ///
    /// Under a gate and re-read inside it, so two readers never both migrate
    /// the same blob -- the second would resurrect rows cleared in between.
    /// Rows already present keep theirs (a crash after writing rows and before
    /// deleting the blob re-runs this harmlessly). The blob carried no queue
    /// times, so a migrated row's TTL counts from the migration.
    async fn migrate_legacy(&self, queue: QueueKind) -> Result<HashMap<String, Vec<u8>>> {
        let _one_at_a_time = self.migration_gate.lock().await;
        let mut all = self.all_keys().await?;
        let legacy = queue_row::legacy_key(queue, self.cid);
        let Some(blob) = all.remove(&legacy) else {
            return Ok(all);
        };
        match stored_map::decode(&blob) {
            stored_map::Decoded::Current(state) => {
                let now = platform_timestamp_millis();
                let mut fresh = Vec::new();
                for (peer, messages) in state {
                    for (id, message) in messages {
                        // A legacy blob predates devices: its peers are first devices.
                        let key = queue_row::row_key(
                            queue,
                            self.cid,
                            PeerAddress::first_device(peer),
                            id,
                        );
                        if all.contains_key(&key) {
                            continue;
                        }
                        let row = Queued {
                            message,
                            queued_at_ms: now,
                        };
                        let value = queue_row::encode(&row)
                            .map_err(|why| storage(format!("Encoding {key}: {why}")))?;
                        fresh.push((key, value));
                    }
                }
                citadel_logging::info!(target: "citadel", "[ILM-STORE] migrating {legacy} to {} row(s)", fresh.len());
                if !fresh.is_empty() {
                    self.set_keys(fresh.clone()).await?;
                }
                all.extend(fresh);
            }
            stored_map::Decoded::Unreadable(why) => {
                self.keep_quarantined(queue, blob, &format!("{legacy}: {why}"))
                    .await?;
                self.delete_keys(vec![legacy]).await?;
                self.channel.set_aside(self.cid, queue, None);
                return Ok(all);
            }
        }
        self.delete_keys(vec![legacy]).await?;
        Ok(all)
    }

    /// Keep an unreadable row's bytes and remove the row, so one bad row does
    /// not fail every read of its queue. If keeping them fails, the row stays.
    async fn quarantine(
        &self,
        queue: QueueKind,
        key: String,
        bytes: Vec<u8>,
        why: &str,
    ) -> Result<()> {
        self.keep_quarantined(queue, bytes, &format!("{key}: {why}"))
            .await?;
        let peer_cid = queue_row::peer_cid_of(queue, self.cid, &key);
        self.delete_keys(vec![key]).await?;
        self.channel.set_aside(self.cid, queue, peer_cid);
        Ok(())
    }

    /// Appended under `quarantine_{queue}-{cid}`, never overwritten: a second
    /// incident must not erase the first.
    async fn keep_quarantined(&self, queue: QueueKind, bytes: Vec<u8>, why: &str) -> Result<()> {
        use intersession_layer_messaging::Backend;
        citadel_logging::error!(target: "citadel", "[ILM-STORE] unreadable ({why}); quarantining {} bytes", bytes.len());
        let key = format!("quarantine_{}", queue_row::queue_name(queue));
        let mut kept: Vec<Vec<u8>> = match self.load_value(&key).await? {
            Some(existing) => bincode2::deserialize(&existing)
                .map_err(|err| storage(format!("Unreadable {key}: {err}")))?,
            None => Vec::new(),
        };
        kept.push(bytes);
        let value = bincode2::serialize(&kept)
            .map_err(|err| storage(format!("Serialising {key}: {err}")))?;
        self.store_value(&key, &value).await
    }
}
