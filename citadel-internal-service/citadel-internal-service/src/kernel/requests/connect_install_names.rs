//! The two names a recorded session is found by: its account's username and its server's
//! address. Either unreadable refuses the session rather than recording it under a placeholder.

use super::connect_install::failure;
use citadel_internal_service_types::InternalServiceResponse;
use citadel_sdk::prelude::{NodeRemote, ProtocolRemoteExt, Ratchet};
use uuid::Uuid;

/// `cid`'s username and server address, or the refusal answering `request_id`.
pub(super) async fn recorded_names<R: Ratchet>(
    remote: &NodeRemote<R>,
    cid: u64,
    request_id: Uuid,
) -> Result<(String, String), Box<InternalServiceResponse>> {
    // Refused rather than recorded under a placeholder: the session is recorded under this name,
    // and a placeholder matches no later Connect's guard, which then runs a second SDK connect
    // against a live session (the ratchet reset the guard prevents).
    let username = match remote.account_manager().get_username_by_cid(cid).await {
        Ok(Some(username)) => username,
        Ok(None) | Err(_) => {
            citadel_sdk::logging::warn!(
                target: "citadel",
                "[Connect] Could not read the username for {}; reporting the connect as \
                 failed rather than recording the session under a placeholder no later \
                 request will match",
                cid
            );
            return Err(Box::new(failure(
                cid,
                request_id,
                format!(
                    "Connected, but could not determine the username for session {}. \
                     Nothing is recorded under a name that would not match; try again.",
                    cid
                ),
            )));
        }
    };

    // Refused rather than reported empty: the UI keys every stored session on
    // `username@serverAddress`, so an empty one matches nothing and the live session reads as
    // dead. An account registered to a WebSocket URL is reported under the URL: its CNAC
    // address is the HTTP edge's, shared by every workspace behind it.
    let server_address = match remote.server_endpoint(cid).await {
        Ok(Some(endpoint)) => Ok(Some(endpoint.to_string())),
        Ok(None) => remote
            .account_manager()
            .get_persistence_handler()
            .get_cnac_by_cid(cid)
            .await
            .map(|cnac| cnac.map(|cnac| cnac.get_connect_info().addr.to_string()))
            .map_err(|err| err.into_string()),
        Err(err) => Err(err.into_string()),
    };
    let server_address = match server_address {
        Ok(Some(server_address)) => server_address,
        Ok(None) | Err(_) => {
            citadel_sdk::logging::warn!(
                target: "citadel",
                "[Connect] Could not read the server address for {}; reporting the \
                 connect as failed rather than under an address nothing matches",
                cid
            );
            return Err(Box::new(failure(
                cid,
                request_id,
                format!(
                    "Connected, but could not determine the server address for session \
                     {}. Nothing is recorded under a name that would not match; try again.",
                    cid
                ),
            )));
        }
    };
    Ok((username, server_address))
}
