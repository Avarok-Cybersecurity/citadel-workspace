//! Following one app session's account until the session is over, and signing it out then.

use super::core::AppAccount;
use super::AppSessions;
use citadel_internal_service_types::InternalServiceResponse;
use std::future::Future;
use tokio::sync::mpsc::UnboundedReceiver;
use tokio::sync::oneshot;

/// Hands every response to `deliver`, which answers whether the session is still held, until it
/// is not. Whether its account is to be signed out: yes when the session was ended (`over`
/// resolves, or is `None`: ended before anything followed it), no when it was replaced or the
/// account's own link ended.
///
/// The end comes first: a response waiting beside it is for a session that is no more.
pub(crate) async fn follow(
    mut responses: UnboundedReceiver<InternalServiceResponse>,
    over: Option<oneshot::Receiver<()>>,
    mut deliver: impl FnMut(InternalServiceResponse) -> bool,
) -> bool {
    let Some(mut over) = over else { return true };
    loop {
        tokio::select! {
            biased;
            ended = &mut over => return ended.is_ok(),
            response = responses.recv() => {
                let Some(response) = response else { return false };
                if !deliver(response) {
                    // No longer held. The entry is taken out before its route is told, so why
                    // it went is still to be heard.
                    return over.await.is_ok();
                }
            }
        }
    }
}

/// Signs `account_cid` out by `close`, unless a session is held for it by then: an open under way
/// is waited for, and one that comes after signs in anew.
pub(crate) async fn sign_out<Closing: Future<Output = ()>>(
    sessions: &AppSessions,
    account: &AppAccount,
    account_cid: u64,
    close: impl FnOnce() -> Closing,
) {
    let install_id = &account.owner.install_id;
    let _turn = sessions.turns.take(install_id, &account.server).await;
    if !sessions.holds_server_cid(account_cid) {
        close().await;
    }
}

#[cfg(test)]
#[path = "route_tests.rs"]
mod tests;
