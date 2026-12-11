//! What the worker is for, decided once it holds its store (citadel-internal-service
//! docs/AGENT-HANDOVER.md): a standby answers handover requests and starts no node; an active
//! agent over a browser store first takes the writer lease.

use crate::config::{AgentRole, ResolvedConfig};
use crate::envelope::AgentToPage;
use crate::worker::post;
use citadel_internal_service::kernel::browser_records::BrowserShelf;
use citadel_internal_service::kernel::handover::{ClaimRefused, Standby};
use citadel_internal_service_types::InternalServiceRequest;
use citadel_io::tokio::sync::mpsc::UnboundedReceiver;
use citadel_sdk::prelude::BackendType;
use std::sync::Arc;

/// The store to build the node over, once this worker holds the store and may write to it; `None`
/// when it was a standby, which has ended. A worker refused the store or the lease never returns:
/// it tells the page and stays idle, since it never started and must not report a fatal.
pub(crate) async fn admit(
    config: &ResolvedConfig,
    handovers: UnboundedReceiver<InternalServiceRequest>,
) -> Result<Option<BackendType>, String> {
    if let Some(lock) = config.store.lock_name() {
        if !crate::store_lock::hold(&lock, config.store_lock_wait_ms).await? {
            post(&AgentToPage::StoreHeld { store: lock });
            return std::future::pending().await;
        }
    }
    let backend = config.store.backend_type();
    match config.role {
        AgentRole::Standby => return standby(backend, handovers).await.map(|()| None),
        AgentRole::Active { lease_ttl_ms } if config.store.keeps_sessions() => {
            drop(handovers);
            let shelf = Arc::new(BrowserShelf::beside(&backend)?);
            let records = Standby::open(backend.clone(), shelf).await?;
            match records.claim_lease(u64::from(lease_ttl_ms)).await {
                Ok(()) => {}
                Err(ClaimRefused::Held(reason)) => {
                    post(&AgentToPage::LeaseHeld { reason });
                    return std::future::pending().await;
                }
                Err(ClaimRefused::Store(why)) => return Err(why),
            }
        }
        AgentRole::Active { .. } => drop(handovers),
    }
    Ok(Some(backend))
}

/// The store only: answers handover requests until the page ends the worker.
async fn standby(
    backend: BackendType,
    mut requests: UnboundedReceiver<InternalServiceRequest>,
) -> Result<(), String> {
    let shelf = Arc::new(BrowserShelf::beside(&backend)?);
    let records = Standby::open(backend, shelf).await?;
    post(&AgentToPage::Ready);
    while let Some(request) = requests.recv().await {
        match records.answer(request).await {
            Some(response) => post(&AgentToPage::Handover {
                response: Box::new(response),
            }),
            None => return Err("a standby answers only the handover requests".into()),
        }
    }
    Ok(())
}
