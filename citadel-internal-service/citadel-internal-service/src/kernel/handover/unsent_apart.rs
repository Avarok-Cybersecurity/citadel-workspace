//! What a browser's own version of an account still has to send, where the installed agent has
//! another account of that number (other_accounts.rs): it goes out only from here, so the page
//! says that it is here.

use super::ports::store_error;
use super::roots_in_record::RootsInRecord;
use super::unsent_superseded::outbound;
use super::Refusal;
use crate::kernel::conversations::command::{read, Inbound};
use crate::kernel::server_host;
use citadel_internal_service_connector::messenger::queue_row;
use citadel_internal_service_types::{InternalServicePayload, InternalServiceRequest, UnsentApart};
use citadel_sdk::logging::warn;
use citadel_sdk::prelude::{server_recorded_in, PersistenceHandler, Ratchet};
use intersession_layer_messaging::MessageMetadata;
use std::collections::BTreeSet;

/// Whether a queued row is a message a person wrote: not a receipt, an edit or a reaction.
fn is_written(row: &[u8]) -> bool {
    let Ok(queued) = queue_row::decode(row) else {
        return false;
    };
    match queued.message.contents() {
        InternalServicePayload::Request(InternalServiceRequest::Message { message, .. }) => {
            matches!(read(message), Some(Inbound::Message { .. }))
        }
        _ => false,
    }
}

async fn of<R: Ratchet>(
    accounts: &PersistenceHandler<R, R>,
    cid: u64,
) -> Result<Option<UnsentApart>, Refusal> {
    let own = accounts.stored_account_record(cid).await;
    let Some(own) = own.map_err(store_error)? else {
        return Ok(None);
    };
    let own = RootsInRecord::<R>::read(cid, own)?;
    let queued = outbound(cid, &own.values());
    let messages = queued.values().filter(|row| is_written(row)).count();
    if messages == 0 {
        return Ok(None);
    }
    let named = own.entries.edit(|map| {
        let host = server_host::in_record(map).or(server_recorded_in(map).url);
        (
            host.map(|host| String::from_utf8_lossy(host).into_owned()),
            false,
        )
    });
    Ok(Some(UnsentApart {
        cid,
        server: named.unwrap_or_else(|| own.address()),
        messages: u32::try_from(messages).unwrap_or(u32::MAX),
    }))
}

pub(super) async fn unsent_in<R: Ratchet>(
    accounts: &PersistenceHandler<R, R>,
    others: &BTreeSet<u64>,
) -> Vec<UnsentApart> {
    let mut found = Vec::new();
    for cid in others {
        match of(accounts, *cid).await {
            Ok(unsent) => found.extend(unsent),
            Err((_, why)) => {
                warn!(target: "citadel", "[HANDOVER] {cid}: what this browser's version still has to send is not known: {why}")
            }
        }
    }
    found
}

#[cfg(test)]
#[path = "unsent_apart_tests.rs"]
mod tests;
