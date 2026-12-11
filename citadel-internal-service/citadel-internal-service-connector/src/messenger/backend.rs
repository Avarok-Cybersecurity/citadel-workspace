pub use crate::messenger::backend_channel::BackendChannel;
pub use crate::messenger::queue_row::{INBOUND_MESSAGE_PREFIX, OUTBOUND_MESSAGE_PREFIX};
use crate::messenger::{PeerAddress, WrappedMessage};
use async_trait::async_trait;
use citadel_internal_service_types::{
    BatchedResponseData, InternalServiceRequest, InternalServiceResponse, KEY_NOT_FOUND,
};
use citadel_io::tokio::sync::Mutex;
use intersession_layer_messaging::{Backend, BackendError, QueueKind, Queued};
use std::sync::Arc;
use uuid::Uuid;

mod rows;

/// Where the tracker value `key` of `cid`'s ILM is among the account's values.
/// Where to leave word, with any bytes, that `cid`'s queues are a copy that may be behind what
/// another agent did with the account: its ILM settles that at its next start (ILM's settle.rs).
pub fn store_is_behind_key(cid: u64) -> String {
    stored_key(intersession_layer_messaging::STORE_IS_BEHIND, cid)
}

/// ILM's storage for one account, over the agent's LocalDB.
///
/// The I/O is `channel`: the agent's own channel (citadel-internal-service
/// `kernel/ilm`) answers the LocalDB requests in-process. Everything else here
/// -- the keys, the map serialisation, the read and write outcomes, the gates --
/// does not depend on the channel.
#[derive(Clone)]
pub struct CitadelWorkspaceBackend<C: BackendChannel> {
    pub cid: u64,
    channel: C,
    // Each message is its own row, so stores and clears never read-modify-
    // write a shared value and need no gate. The one exception is migrating a
    // legacy one-blob queue, which must happen once (backend/rows.rs).
    migration_gate: Arc<Mutex<()>>,
}

/// Did that write actually happen?
///
/// Separated from the socket so the decision can be tested exhaustively against
/// real response values instead of a mocked agent, and so the three write paths
/// share ONE answer. They did not: the old queue write and `store_value` asked
/// `wait_for_response(..).is_some()` — the presence of a reply — while
/// `store_values_batched` matched the variant and carried a comment saying all
/// three "must agree". A `LocalDBSetKVFailure` is a reply, and the agent sends
/// one on a backend error, on a failed `propose_target`, and on the ownership-gate
/// refusal. So a refused write returned `Ok(())`, the map read as stored, ILM read
/// as queued, and the sender saw a message as sent that nothing would retransmit.
/// The LocalDB key a value of account `cid`'s messaging is stored under.
pub fn stored_key(key: &str, cid: u64) -> String {
    format!("{key}-{cid}")
}

pub(crate) fn write_outcome(
    response: InternalServiceResponse,
    what: &str,
) -> Result<(), BackendError<WrappedMessage>> {
    match response {
        InternalServiceResponse::LocalDBSetKVSuccess(_) => Ok(()),
        other => Err(BackendError::StorageError(format!(
            "Writing {what} was refused or failed: {other:?}"
        ))),
    }
}

/// Absent, present, or unreadable — three outcomes, not two.
///
/// `load_values_batched` folded every non-success into `None`, so a backend
/// error read as "no such key". `MessageTracker::new` then starts with an empty
/// delivery frontier: already-received messages are re-delivered, ACK state is
/// reset and the next-id counter restarts, on an error that should have failed
/// initialisation. The old queue read drew this distinction; this is the
/// same mechanism in the batched path, which it was never carried to.
pub fn read_outcome(
    response: InternalServiceResponse,
    key: &str,
) -> Result<Option<Vec<u8>>, BackendError<WrappedMessage>> {
    match response {
        InternalServiceResponse::LocalDBGetKVSuccess(success) => Ok(Some(success.value)),
        InternalServiceResponse::LocalDBGetKVFailure(failure)
            if failure.message == KEY_NOT_FOUND =>
        {
            Ok(None)
        }
        InternalServiceResponse::LocalDBGetKVFailure(failure) => Err(BackendError::StorageError(
            format!("Failed to read key={key}: {}", failure.message),
        )),
        other => Err(BackendError::StorageError(format!(
            "Unexpected response reading key={key}: {other:?}"
        ))),
    }
}

impl<C: BackendChannel> CitadelWorkspaceBackend<C> {
    /// A backend for `cid` whose LocalDB requests go through `channel`.
    pub fn with_channel(cid: u64, channel: C) -> Self {
        Self {
            cid,
            channel,
            migration_gate: Arc::new(Mutex::new(())),
        }
    }

    async fn request(
        &self,
        request: InternalServiceRequest,
        request_id: Uuid,
    ) -> Result<InternalServiceResponse, BackendError<WrappedMessage>> {
        self.channel.request(request, request_id).await
    }

    /// Sends multiple requests in a single batch and waits for all responses.
    /// This is more efficient than sequential requests as it:
    /// 1. Uses a single network roundtrip
    /// 2. Backend executes all requests in parallel
    /// 3. Avoids sequential await blocking in WASM
    ///
    /// Returns responses in the same order as the input requests.
    pub async fn send_batched(
        &self,
        requests: Vec<InternalServiceRequest>,
    ) -> Result<Vec<InternalServiceResponse>, BackendError<WrappedMessage>> {
        if requests.is_empty() {
            return Ok(Vec::new());
        }

        let batch_request_id = Uuid::new_v4();
        citadel_logging::info!(target: "citadel", "[SEND_BATCHED] Sending {} requests in batch, request_id={}", requests.len(), batch_request_id);

        let batched_request = InternalServiceRequest::Batched {
            request_id: batch_request_id,
            commands: requests,
        };

        match self.request(batched_request, batch_request_id).await? {
            InternalServiceResponse::BatchedResponse(BatchedResponseData { results, .. }) => {
                Ok(results)
            }
            other => {
                citadel_logging::warn!(target: "citadel", "[SEND_BATCHED] Unexpected response type: {:?}", other);
                Err(BackendError::StorageError(
                    "Unexpected response type for batched request".to_string(),
                ))
            }
        }
    }

    /// Loads multiple values in a single batched request.
    /// More efficient than calling load_value() multiple times.
    pub async fn load_values_batched(
        &self,
        keys: &[&str],
    ) -> Result<Vec<Option<Vec<u8>>>, BackendError<WrappedMessage>> {
        if keys.is_empty() {
            return Ok(Vec::new());
        }

        // Build batch of LocalDBGetKV requests
        let requests: Vec<InternalServiceRequest> = keys
            .iter()
            .map(|key| InternalServiceRequest::LocalDBGetKV {
                request_id: Uuid::new_v4(),
                cid: self.cid,
                peer_cid: None,
                key: stored_key(key, self.cid),
            })
            .collect();

        let responses = self.send_batched(requests).await?;

        // Positional mapping needs the positions to line up.
        //
        // `store_values_batched` below already refuses a short reply; this twin
        // did not, and instead papered over one with `keys.get(index)` falling
        // back to `"<unknown>"`. The agent builds a batch response with
        // `filter_map`, dropping any sub-command whose handler answered nothing,
        // so a short array is reachable -- and every value after the gap is then
        // attributed to the WRONG KEY.
        //
        // That is not a visible error. `MessageTracker::new` loads six keys, and
        // five of them are `HashMap<u64, u64>`: `last_acked` deserialises
        // perfectly from `last_sent`'s bytes. The result is a delivery frontier
        // built from the wrong counters -- re-minted ids, re-delivery, and
        // duplicates swallowed as already-seen -- with nothing anywhere reporting
        // a fault.
        if responses.len() != keys.len() {
            return Err(BackendError::StorageError(format!(
                "Batched read expected {} results, got {}; the remaining values would be \
                 attributed to the wrong keys",
                keys.len(),
                responses.len()
            )));
        }

        let mut results: Vec<Option<Vec<u8>>> = Vec::with_capacity(responses.len());
        for (index, resp) in responses.into_iter().enumerate() {
            results.push(read_outcome(resp, keys[index])?);
        }

        Ok(results)
    }
}

#[async_trait]
impl<C: BackendChannel> Backend<WrappedMessage> for CitadelWorkspaceBackend<C> {
    async fn store_outbound(
        &self,
        message: WrappedMessage,
    ) -> Result<(), BackendError<WrappedMessage>> {
        self.put_row(QueueKind::Outbound, message).await
    }

    async fn store_inbound(
        &self,
        message: WrappedMessage,
    ) -> Result<(), BackendError<WrappedMessage>> {
        self.put_row(QueueKind::Inbound, message).await
    }

    async fn clear_message_inbound(
        &self,
        peer_id: PeerAddress,
        message_id: u64,
    ) -> Result<(), BackendError<WrappedMessage>> {
        self.delete_rows(QueueKind::Inbound, peer_id, &[message_id])
            .await
    }

    async fn clear_message_outbound(
        &self,
        peer_id: PeerAddress,
        message_id: u64,
    ) -> Result<(), BackendError<WrappedMessage>> {
        self.delete_rows(QueueKind::Outbound, peer_id, &[message_id])
            .await
    }

    /// One batch of deletes: a cumulative ACK routinely retires a whole window.
    async fn clear_messages_outbound(
        &self,
        peer_id: PeerAddress,
        message_ids: &[u64],
    ) -> Result<(), BackendError<WrappedMessage>> {
        if message_ids.is_empty() {
            return Ok(());
        }
        self.delete_rows(QueueKind::Outbound, peer_id, message_ids)
            .await
    }

    async fn get_pending_outbound(
        &self,
    ) -> Result<Vec<WrappedMessage>, BackendError<WrappedMessage>> {
        Ok(self
            .list(QueueKind::Outbound)
            .await?
            .into_iter()
            .map(|row| row.message)
            .collect())
    }

    async fn get_pending_inbound(
        &self,
    ) -> Result<Vec<WrappedMessage>, BackendError<WrappedMessage>> {
        Ok(self
            .list(QueueKind::Inbound)
            .await?
            .into_iter()
            .map(|row| row.message)
            .collect())
    }

    async fn get_queued(
        &self,
        queue: QueueKind,
    ) -> Result<Vec<Queued<WrappedMessage>>, BackendError<WrappedMessage>> {
        self.list(queue).await
    }

    /// The tracker's values FIRST, then the rows' removal, as two requests.
    ///
    /// LocalDB has no transactions, and a `Batched` request is not one either:
    /// the agent answers its own sequentially, but a batch through a window's
    /// connection runs its commands concurrently. So the order is enforced by
    /// waiting for the first. A crash between the two leaves rows at or below
    /// the stored delivery frontier: on the next pass ILM finds them already
    /// delivered (`safe_to_ack`), re-acknowledges and clears them -- never a
    /// lost row and never a second delivery.
    async fn commit_inbound(
        &self,
        peer_id: PeerAddress,
        message_ids: &[u64],
        values: &[(&str, Vec<u8>)],
    ) -> Result<(), BackendError<WrappedMessage>> {
        self.store_values_batched(values).await?;
        if message_ids.is_empty() {
            return Ok(());
        }
        self.delete_rows(QueueKind::Inbound, peer_id, message_ids)
            .await
    }

    async fn store_value(
        &self,
        key: &str,
        value: &[u8],
    ) -> Result<(), BackendError<WrappedMessage>> {
        let request_id = Uuid::new_v4();
        let unique_key = stored_key(key, self.cid);

        let request = InternalServiceRequest::LocalDBSetKV {
            request_id,
            cid: self.cid,
            peer_cid: None,
            key: unique_key,
            value: value.to_vec(),
        };

        let response = self.request(request, request_id).await?;

        write_outcome(
            response,
            &format!("the value for key={key}"),
        )
        .inspect(|_| {
            citadel_logging::debug!(target: "citadel", "[STORE_VALUE] Stored value for key={}", key);
        })
    }

    async fn load_value(&self, key: &str) -> Result<Option<Vec<u8>>, BackendError<WrappedMessage>> {
        let request_id = Uuid::new_v4();
        let unique_key = stored_key(key, self.cid);

        let request = InternalServiceRequest::LocalDBGetKV {
            request_id,
            cid: self.cid,
            peer_cid: None,
            key: unique_key,
        };

        let response = self.request(request, request_id).await?;

        // The singular twin of `load_values_batched`, and it had the same defect
        // twice: `_ => Ok(None)` turned a backend error into an absent key, and a
        // TIMEOUT returned `Ok(None)` under a comment that said so out loud --
        // "assume the key doesn't exist". Neither was flagged; both were found by
        // grepping the mechanism after fixing the batched path.
        //
        // This is how the delivery frontier and the next-id counter are read. A
        // read that failed, reported as "nothing stored", restarts the counter and
        // re-delivers messages the peer has already seen.
        let value = read_outcome(response, key)?;
        citadel_logging::debug!(target: "citadel", "[LOAD_VALUE] Loaded value for key={}", key);
        Ok(value)
    }

    async fn load_values_batched(
        &self,
        keys: &[&str],
    ) -> Result<Vec<Option<Vec<u8>>>, BackendError<WrappedMessage>> {
        // Delegate to the inherent method that uses batched network requests
        CitadelWorkspaceBackend::<C>::load_values_batched(self, keys).await
    }

    /// One round trip for the whole set, mirroring `load_values_batched`.
    ///
    /// The inbound path writes the receipt map and the per-peer high-water mark
    /// for every arriving message, inline in the single sequential listener.
    /// Two separate `store_value` calls meant two round trips to the agent per
    /// message, each of which holds up ALL inbound processing -- ACKs
    /// included -- until the agent answers.
    async fn store_values_batched(
        &self,
        entries: &[(&str, Vec<u8>)],
    ) -> Result<(), BackendError<WrappedMessage>> {
        if entries.is_empty() {
            return Ok(());
        }

        let requests: Vec<InternalServiceRequest> = entries
            .iter()
            .map(|(key, value)| InternalServiceRequest::LocalDBSetKV {
                request_id: Uuid::new_v4(),
                cid: self.cid,
                peer_cid: None,
                key: stored_key(key, self.cid),
                value: value.clone(),
            })
            .collect();

        let responses = self.send_batched(requests).await?;

        // A missing or failed acknowledgement is a failure, not a silence to
        // step over: the row writes and `store_value` both refuse to report an
        // unacknowledged write as success, and this must agree with them.
        for (index, response) in responses.iter().enumerate() {
            if !matches!(response, InternalServiceResponse::LocalDBSetKVSuccess(_)) {
                let key = entries[index].0;
                return Err(BackendError::StorageError(format!(
                    "Batched store for key={key} was not acknowledged: {response:?}"
                )));
            }
        }
        if responses.len() != entries.len() {
            return Err(BackendError::StorageError(format!(
                "Batched store expected {} acknowledgements, got {}",
                entries.len(),
                responses.len()
            )));
        }
        Ok(())
    }
}

#[cfg(test)]
mod response_classification;

#[cfg(test)]
mod map_channel;
#[cfg(test)]
mod rows_tests;
#[cfg(test)]
mod through_any_channel;
