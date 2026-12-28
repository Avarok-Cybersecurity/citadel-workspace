//! Which connection may have which account's records (docs/AGENT-HANDOVER.md, "Whose accounts").
//!
//! - statement.rs: what is signed to show a copy, pure.
//! - ledger.rs: what each connection has shown, and the two levels it opens, pure over the clock.
//! - sign_ins.rs: the answers to a request that show an account.
//! - begins.rs: an account that begins or ends on this device while others are shown.

pub(crate) mod attempts;
pub(crate) mod begins;
pub(crate) mod ledger;
pub(crate) mod sign_ins;
mod statement;

#[cfg(test)]
pub(crate) use statement::sign as copy_signature;

use crate::kernel::handover::accounts_of_this_device;
use citadel_internal_service_types::{
    AccountCopySignature, AccountProof, AccountProofAnswer, AccountProofStep,
    InternalServiceResponse,
};
use citadel_sdk::prelude::{AccountSigningKey, PersistenceHandler, Ratchet};
use ledger::AccountProofs;
use std::collections::HashMap;
use std::sync::Arc;
use uuid::Uuid;

/// A browser holds a few accounts; more signatures than this are not looked at.
const AT_MOST: usize = 256;

/// The signing key of each account in `accounts` that has one.
async fn keys<R: Ratchet>(
    accounts: &PersistenceHandler<R, R>,
) -> Result<Vec<(u64, AccountSigningKey)>, String> {
    let held = accounts.get_clients_metadata(None).await;
    let mut keys = Vec::new();
    for cid in accounts_of_this_device(&held.map_err(|e| e.into_string())?) {
        // One that cannot be read shows nothing, and keeps no other from being shown.
        let Ok(Some(account)) = accounts.get_cnac_by_cid(cid).await else {
            continue;
        };
        keys.extend(account.p2p_signing_key().map(|key| (cid, key)));
    }
    Ok(keys)
}

/// A step on the agent that lends: it gives numbers and checks what is shown, and signs nothing,
/// since a program could have it sign its own number.
pub(crate) async fn checks<R: Ratchet>(
    proofs: &Arc<AccountProofs>,
    accounts: &PersistenceHandler<R, R>,
    connection: Uuid,
    step: AccountProofStep,
    now_ms: u64,
) -> Result<AccountProofAnswer, String> {
    match step {
        AccountProofStep::Ask => Ok(AccountProofAnswer::Challenge(
            proofs.ask(connection, now_ms)?,
        )),
        AccountProofStep::Sign(_) => Err("the installed agent signs for no page".to_string()),
        AccountProofStep::Show(shown) => {
            let spent = proofs.spend(connection, now_ms)?;
            if shown.len() > AT_MOST {
                return Err(format!("more than {AT_MOST} accounts at once"));
            }
            let showing = proofs.showing();
            let keys: HashMap<u64, Vec<u8>> = keys(accounts)
                .await?
                .into_iter()
                .filter(|(cid, _)| shown.iter().any(|one| one.cid == *cid))
                .map(|(cid, key)| (cid, key.public_key()))
                .collect();
            proofs.check(&spent, &shown, &keys, &showing);
            Ok(AccountProofAnswer::Proved {
                cids: proofs.accounts(connection),
            })
        }
    }
}

/// A step on the page's own agent, whose only client is the page: it signs, and asks nothing.
pub(crate) async fn signs<R: Ratchet>(
    accounts: &PersistenceHandler<R, R>,
    step: AccountProofStep,
) -> Result<AccountProofAnswer, String> {
    let AccountProofStep::Sign(challenge) = step else {
        return Err("a page shows its accounts to the installed agent".to_string());
    };
    let signed = keys(accounts).await?;
    let signed = signed.iter().filter_map(|(cid, key)| {
        statement::sign(key, &challenge, *cid).map(|signature| AccountCopySignature {
            cid: *cid,
            signature,
        })
    });
    Ok(AccountProofAnswer::Signed(signed.collect()))
}

pub(crate) fn answer(
    request_id: Uuid,
    done: Result<AccountProofAnswer, String>,
) -> InternalServiceResponse {
    InternalServiceResponse::AccountProof(AccountProof {
        cid: 0,
        request_id: Some(request_id),
        answer: done.unwrap_or_else(AccountProofAnswer::Failed),
    })
}

#[cfg(test)]
#[path = "proof_tests.rs"]
mod tests;
