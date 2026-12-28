//! A page beside its installed agent: it asks for the accounts' records, and the browser's agent
//! that follows takes them into a store of its own.

use super::Sink;
use crate::support::{expect, temp_store, Stream};
use citadel_internal_service::kernel::handover::Standby;
use citadel_internal_service::kernel::kept_sessions::MemoryShelf;
use citadel_internal_service_test_common as common;
use citadel_internal_service_types::{
    AccountRecordKey, AccountRecords, AccountRecordsExported, InternalServiceRequest,
    InternalServiceResponse, LeaseIntent,
};
use citadel_sdk::prelude::BackendType;
use std::collections::BTreeSet;
use std::error::Error;
use std::path::PathBuf;
use std::sync::Arc;
use uuid::Uuid;

pub type Page = (Sink, Stream);

pub const TTL_MS: u64 = 60_000;

pub fn import(records: AccountRecords, lease: LeaseIntent) -> InternalServiceRequest {
    InternalServiceRequest::ImportAccountRecords {
        request_id: Uuid::new_v4(),
        records,
        lease,
    }
}

pub fn export(renew_lease_for_ms: Option<u64>) -> InternalServiceRequest {
    InternalServiceRequest::ExportAccountRecords {
        request_id: Uuid::new_v4(),
        renew_lease_for_ms,
        with_page_values: true,
        with_file_keys: true,
        only_kept_sessions: false,
    }
}

pub async fn lent(page: &mut Page) -> Result<AccountRecordsExported, Box<dyn Error>> {
    common::send(&mut page.0, export(Some(TTL_MS))).await?;
    let lent = expect(&mut page.1, |r| match r {
        InternalServiceResponse::AccountRecordsExported(done) => Some(Ok(done)),
        InternalServiceResponse::HandoverFailure(failed) => Some(Err(format!("{failed:?}"))),
        _ => None,
    });
    Ok(*lent.await??)
}

/// A page binds to its installed agent with nothing of its own to give: the agent writes from
/// here on, and a copy says so.
pub fn leads() -> InternalServiceRequest {
    let nothing = AccountRecords {
        lease: None,
        records: Vec::new(),
        removed: None,
        settled: None,
        another: None,
    };
    import(nothing, LeaseIntent::TakeLease { ttl_ms: TTL_MS })
}

/// The browser's agent beside the page, on a store of its own.
pub struct Browser {
    pub store: PathBuf,
    pub standby: Standby,
}

impl Browser {
    pub async fn new() -> Result<Self, Box<dyn Error>> {
        let store = temp_store();
        let backend = BackendType::Filesystem(store.to_string_lossy().into_owned());
        let standby = Standby::open(backend, Arc::new(MemoryShelf::default())).await?;
        Ok(Self { store, standby })
    }

    /// Takes the page's next copy, and says which records it wrote.
    pub async fn follows(
        &self,
        copy: AccountRecords,
    ) -> Result<Vec<AccountRecordKey>, Box<dyn Error>> {
        match self
            .standby
            .answer(import(copy, LeaseIntent::FollowLease))
            .await
        {
            Some(InternalServiceResponse::AccountRecordsImported(done)) => Ok(done.written),
            other => Err(format!("{other:?}").into()),
        }
    }

    pub async fn has(&self) -> Result<BTreeSet<u64>, Box<dyn Error>> {
        match self.standby.answer(export(None)).await {
            Some(InternalServiceResponse::AccountRecordsExported(done)) => Ok(done
                .records
                .records
                .iter()
                .filter_map(|record| match record.key {
                    AccountRecordKey::Account { cid } if record.bytes.is_some() => Some(cid),
                    _ => None,
                })
                .collect()),
            other => Err(format!("{other:?}").into()),
        }
    }
}
