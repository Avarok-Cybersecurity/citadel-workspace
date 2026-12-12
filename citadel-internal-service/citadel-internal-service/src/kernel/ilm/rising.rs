//! The account's stored counters only ever rise (intersession-layer-messaging `RISING_KEYS`).
//!
//! A write carries the values of the memory it was made from. One from an instance being
//! replaced, or one that reaches the store after a newer one, would lower what the newer instance
//! stored -- the next number among them, and a later start would give out a number the peer has
//! already delivered. So the store keeps, per peer, the larger of what it holds and what it is
//! given: read and written under one lock per account, by a task a caller that stops waiting
//! cannot cancel halfway.

use super::HostIo;
use citadel_internal_service_connector::messenger::backend::{read_outcome, stored_key};
use citadel_internal_service_types::{InternalServiceRequest, InternalServiceResponse};
use intersession_layer_messaging::RISING_KEYS;
use parking_lot::Mutex;
use std::collections::HashMap;
use std::sync::{Arc, LazyLock};
use uuid::Uuid;

/// One per account in this agent, whichever instance or channel writes. Never shrinks: one small
/// entry per account the agent has written for.
static WRITING: LazyLock<Mutex<HashMap<u64, Arc<tokio::sync::Mutex<()>>>>> =
    LazyLock::new(Mutex::default);

fn lock_of(cid: u64) -> Arc<tokio::sync::Mutex<()>> {
    WRITING.lock().entry(cid).or_default().clone()
}

/// Runs `work` while no counter write of account `cid` is under way: for what reads or replaces
/// the account's whole record (handover/ports.rs). A write already under way lands first, and none
/// starts until `work` is done, so an imported record is never lowered by a write made before it.
pub(crate) async fn exclusive<T>(cid: u64, work: impl std::future::Future<Output = T>) -> T {
    let _writing = lock_of(cid).lock_owned().await;
    work.await
}

/// The account whose rising values `request` writes, if it writes any.
pub(super) fn account_of(request: &InternalServiceRequest) -> Option<u64> {
    match request {
        InternalServiceRequest::LocalDBSetKV { cid, key, .. } => rising(key, *cid).then_some(*cid),
        InternalServiceRequest::Batched { commands, .. } => commands.iter().find_map(account_of),
        _ => None,
    }
}

fn rising(key: &str, cid: u64) -> bool {
    RISING_KEYS.iter().any(|name| stored_key(name, cid) == key)
}

/// Answers `request` with each rising value raised to what is stored, where that is higher.
pub(super) async fn answer(
    io: Arc<dyn HostIo>,
    cid: u64,
    request: InternalServiceRequest,
) -> Result<InternalServiceResponse, String> {
    let lock = lock_of(cid);
    let landed = citadel_io::spawn(async move {
        let _writing = lock.lock().await;
        let request = match request {
            InternalServiceRequest::Batched {
                request_id,
                commands,
            } => {
                let mut raised = Vec::with_capacity(commands.len());
                for command in commands {
                    raised.push(raise(io.as_ref(), command).await?);
                }
                InternalServiceRequest::Batched {
                    request_id,
                    commands: raised,
                }
            }
            single => raise(io.as_ref(), single).await?,
        };
        Ok(io.local_db(request).await)
    });
    landed
        .await
        .map_err(|e| format!("a counter write did not finish: {e}"))?
}

async fn raise(
    io: &dyn HostIo,
    request: InternalServiceRequest,
) -> Result<InternalServiceRequest, String> {
    let InternalServiceRequest::LocalDBSetKV {
        request_id,
        cid,
        peer_cid,
        key,
        value,
    } = request
    else {
        return Ok(request);
    };
    if !rising(&key, cid) {
        return Ok(InternalServiceRequest::LocalDBSetKV {
            request_id,
            cid,
            peer_cid,
            key,
            value,
        });
    }
    let read = InternalServiceRequest::LocalDBGetKV {
        request_id: Uuid::new_v4(),
        cid,
        peer_cid,
        key: key.clone(),
    };
    let value = match read_outcome(io.local_db(read).await, &key).map_err(|e| format!("{e:?}"))? {
        Some(stored) => higher(&key, &stored, &value)?,
        None => value,
    };
    Ok(InternalServiceRequest::LocalDBSetKV {
        request_id,
        cid,
        peer_cid,
        key,
        value,
    })
}

/// `given`, with every peer at least where `stored` has it, and no peer `stored` has left out.
///
/// Read as (cid, id) pairs: a peer address is stored as its cid alone (connector
/// `peer_address.rs`), so one map may hold the same cid twice, once per device. The larger is
/// kept: for a counter, the safe one.
fn higher(key: &str, stored: &[u8], given: &[u8]) -> Result<Vec<u8>, String> {
    let read = |bytes: &[u8], which: &str| {
        bincode2::deserialize::<Vec<(u64, u64)>>(bytes)
            .map_err(|e| format!("{which} {key} cannot be read: {e}"))
    };
    let mut raised: HashMap<u64, u64> = HashMap::new();
    for (cid, id) in read(given, "the")?
        .into_iter()
        .chain(read(stored, "the stored")?)
    {
        let entry = raised.entry(cid).or_insert(id);
        *entry = (*entry).max(id);
    }
    bincode2::serialize(&raised).map_err(|e| format!("{key} cannot be written: {e}"))
}

#[cfg(test)]
#[path = "rising_tests.rs"]
mod tests;
