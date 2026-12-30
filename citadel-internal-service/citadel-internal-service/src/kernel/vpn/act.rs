//! `VpnAct`: what a window asks the agent to do. The consents are the agent's to write; the
//! tunnel's own actions wait for the tunnel driver.

use citadel_internal_service_types::vpn::{VpnAction, VpnFailureReason};

use super::consents::{self, Consents};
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
            let now = (
                &person.terms.identity,
                super::advertised::records(person.terms.records),
            );
            if now != (&identity, records) {
                return Err(StoreError::Refused(VpnFailureReason::OfferChanged));
            }
            consents::agree_person(current, cid, person.terms.clone())
        }
        VpnAction::WithdrawPerson { cid } => consents::withdraw_person(current, cid),
        VpnAction::ChooseRecords { .. } | VpnAction::AgreeRecords(_) => {
            return Err(StoreError::Refused(VpnFailureReason::Unavailable))
        }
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

/// The server identity a workspace agreement binds to; refused when the agent holds none.
fn held_server<'a>(cx: &Context<'a>) -> Result<&'a str, StoreError> {
    cx.server
        .ok_or(StoreError::Refused(VpnFailureReason::Unavailable))
}
