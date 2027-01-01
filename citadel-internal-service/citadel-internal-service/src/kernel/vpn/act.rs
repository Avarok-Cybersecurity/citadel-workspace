//! `VpnAct`: what a window asks the agent to do. The consents are the agent's to write; the
//! tunnel's own actions wait for the tunnel driver.

use citadel_internal_service_types::vpn::{
    VpnAction, VpnFailureReason, VpnRecordsAgreed, VpnRecordsChoice,
};
use citadel_sdk::vpn::citadel_vpn::Records;

use super::consents::{self, Consents};
use super::my_records::MyRecords;
use super::respond::Context;
use super::store::StoreError;

/// `consents` after `action`, saved when it changed them.
pub(crate) async fn apply(
    cx: &Context<'_>,
    current: Consents,
    action: VpnAction,
) -> Result<Consents, StoreError> {
    let changed = match action {
        VpnAction::AgreeWorkspace => {
            let server = held_server(cx)?;
            consents::agree_workspace(current, server, cx.workspace_servers)
        }
        VpnAction::WithdrawWorkspace => consents::withdraw_workspace(current),
        VpnAction::AcknowledgeNewServer { cid } => {
            let server = held_server(cx)?;
            consents::acknowledge(current, server, cid)
                .ok_or(StoreError::Refused(VpnFailureReason::NoConsent))?
        }
        VpnAction::AgreePerson {
            cid,
            identity,
            records,
        } => {
            let offered = cx.people.iter().find(|person| person.cid == cid);
            let person = offered.ok_or(StoreError::Refused(VpnFailureReason::NotOffered))?;
            let keeps = current.records.kept_by(person.states);
            if (&person.terms.identity, super::advertised::records(keeps)) != (&identity, records) {
                return Err(StoreError::Refused(VpnFailureReason::OfferChanged));
            }
            let agreed = consents::agree_person(current, cid, person.terms.clone());
            match keeps {
                Records::Counts => agreed,
                Records::Connections { days } => Consents {
                    records: agreed.records.agree(cid, days),
                    ..agreed
                },
            }
        }
        VpnAction::WithdrawPerson { cid } => consents::withdraw_person(current, cid),
        VpnAction::ChooseRecords { choice, agree_to } => Consents {
            records: choose_records(cx, current.records, choice, agree_to)?,
            ..current
        },
        VpnAction::AgreeRecords(agreed) => Consents {
            records: agree_records(cx, current.records, agreed)?,
            ..current
        },
        // The tunnel's own: asked of it once answered (drive.rs). They change no consent.
        VpnAction::Pause { .. } | VpnAction::Resume | VpnAction::ContinueDespiteOverlap => {
            return Ok(current)
        }
        // It changes no consent. On Linux an administrator was asked before this answer
        // (requests/vpn.rs, `helper_approval`).
        // @human-review: on macOS the menu-bar app is to do it (10 §10.4); nothing asks it yet.
        VpnAction::PrepareHelper => return Ok(current),
    };
    consents::save(cx.store, &changed).await?;
    Ok(changed)
}

/// `mine` after `choice`. Refused where the server in use would then keep what was not agreed to:
/// its tunnel goes on as it was.
fn choose_records(
    cx: &Context<'_>,
    mine: MyRecords,
    choice: VpnRecordsChoice,
    agree_to: Option<VpnRecordsAgreed>,
) -> Result<MyRecords, StoreError> {
    let mine = mine.choose(choice);
    let mine = match agree_to {
        Some(agreed) => agree_records(cx, mine, agreed)?,
        None => mine,
    };
    let in_use = cx.tunnel.as_ref().and_then(|tunnel| tunnel.server);
    let due = in_use.and_then(|cid| Some((cid, mine.due(cid, cx.stated(cid)?)?)));
    match due {
        Some((cid, days)) => Err(StoreError::Refused(VpnFailureReason::RecordsNotAgreed {
            cid,
            days,
        })),
        None => Ok(mine),
    }
}

/// `mine` with the days `agreed` to, which the server must state now.
fn agree_records(
    cx: &Context<'_>,
    mine: MyRecords,
    VpnRecordsAgreed { cid, days }: VpnRecordsAgreed,
) -> Result<MyRecords, StoreError> {
    let stated = cx.stated(cid);
    let stated = stated.ok_or(StoreError::Refused(VpnFailureReason::NotOffered))?;
    match mine.kept_by(stated) {
        Records::Connections { days: now } if now == days => Ok(mine.agree(cid, days)),
        _ => Err(StoreError::Refused(VpnFailureReason::OfferChanged)),
    }
}

/// The server identity a workspace agreement binds to; refused when the agent holds none.
fn held_server<'a>(cx: &Context<'a>) -> Result<&'a str, StoreError> {
    cx.server
        .ok_or(StoreError::Refused(VpnFailureReason::Unavailable))
}
