//! What the installed agent's list says of a handover request it answered (kernel/record_copies),
//! and the notice of accounts it took in.

use crate::kernel::handover::THIS_AGENT;
use crate::kernel::record_copies::{list::Asker, told};
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{
    AccountRecordKey, HandoverFailure, HandoverRefusal, InternalServiceRequest,
    InternalServiceResponse, LeaseHolder, RecordCopyOutcome,
};
use citadel_sdk::logging::warn;
use citadel_sdk::prelude::Ratchet;
use uuid::Uuid;

/// A request that moves records, by which way.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Asked {
    Copy,
    /// `nothing`: a page takes the lease for the agent this way, with no record in it.
    Take {
        nothing: bool,
    },
}

impl Asked {
    pub(super) fn of(request: &InternalServiceRequest) -> Option<Self> {
        match request {
            InternalServiceRequest::ExportAccountRecords { .. } => Some(Self::Copy),
            InternalServiceRequest::ImportAccountRecords { records, .. } => Some(Self::Take {
                nothing: records.records.is_empty(),
            }),
            _ => None,
        }
    }

    fn outcome(self, response: &InternalServiceResponse) -> Option<RecordCopyOutcome> {
        match response {
            InternalServiceResponse::AccountRecordsExported(_) => Some(RecordCopyOutcome::Lent),
            InternalServiceResponse::AccountRecordsImported(_) => {
                (self != Self::Take { nothing: true }).then_some(RecordCopyOutcome::Taken)
            }
            InternalServiceResponse::HandoverFailure(HandoverFailure {
                reason, detail, ..
            }) => Some(RecordCopyOutcome::Refused {
                reason: *reason,
                detail: *detail,
                taking: self != Self::Copy,
            }),
            _ => None,
        }
    }
}

pub(super) async fn note<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    conn: Uuid,
    asked: Asked,
    response: &InternalServiceResponse,
) {
    if THIS_AGENT != LeaseHolder::InstalledAgent {
        return;
    }
    let Some(outcome) = asked.outcome(response) else {
        return;
    };
    let asker = Asker {
        origin: this.control_origins.origin(&conn),
        user_agent: None,
    };
    let origin = asker.origin.clone();
    let now = crate::kernel::resume::wall_clock_ms();
    this.record_copies.note(conn, asker, outcome, now).await;
    if let InternalServiceResponse::AccountRecordsImported(imported) = response {
        tell(this, &imported.written, origin.as_deref()).await;
    }
}

/// Tells the person which accounts came, wherever this agent's notices are shown.
async fn tell<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    written: &[AccountRecordKey],
    origin: Option<&str>,
) {
    let accounts = this.remote().account_manager().get_persistence_handler();
    let held = match accounts.get_clients_metadata(None).await {
        Ok(held) => held,
        Err(err) => {
            return warn!(target: "citadel", "[RECORDS] the accounts taken in were not named to the person: {}", err.into_string())
        }
    };
    let mut taken = Vec::new();
    for key in written {
        let AccountRecordKey::Account { cid } = key else {
            continue;
        };
        let Some(account) = held.iter().find(|account| account.cid == *cid) else {
            continue;
        };
        let host = crate::kernel::server_host::load_from(accounts, *cid).await;
        taken.push(told::Taken {
            cid: *cid,
            username: account.username.clone(),
            server_host: host.unwrap_or_else(|why| {
                warn!(target: "citadel", "[RECORDS] {why}");
                None
            }),
        });
    }
    if let Some(notice) = told::notice(&taken, origin) {
        this.notices.send_notice(&notice);
    }
}

/// The list, to an admitted page.
pub(super) async fn listed<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    request_id: Uuid,
    from_a_page: bool,
) -> InternalServiceResponse {
    let refused = match from_a_page {
        true => match this.record_copies.shown(request_id).await {
            Ok(copies) => return InternalServiceResponse::RecordCopies(copies),
            Err(why) => (HandoverRefusal::Store, why),
        },
        false => (
            HandoverRefusal::NotAPage,
            super::handover::FOR_PAGES.to_string(),
        ),
    };
    crate::kernel::handover::failure(request_id, "list", refused.into())
}
