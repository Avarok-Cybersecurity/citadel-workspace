//! An identity account whose server drops it is signed in again only by the server it pinned: one
//! naming another identity, at the same address and holding the same accounts, does not get the
//! session, and the window is told so.

use crate::identity::*;
use crate::support;

use citadel_internal_service_test_common as common;
use citadel_internal_service_types::{FailureReason, InternalServiceResponse};
use citadel_sdk::prelude::*;
use citadel_user::auth::pq::oprf::OprfSeed;
use citadel_user::auth::pq::record::KsfParams;
use citadel_user::auth::pq::server::PqAuthServerSettings;
use parking_lot::Mutex;
use std::error::Error;
use std::path::Path;
use std::sync::Arc;
use uuid::Uuid;

pub const PINNED: [u8; 32] = [31; 32];

/// The workspace server under `key`, reached at `port`, over the accounts kept in `store`.
async fn server(port: u16, key: [u8; 32], store: &Path) -> Result<ChallengeServer, Box<dyn Error>> {
    server_that(true, port, key, store).await
}

/// As [`server`]; one that does not `names_itself` tells no client whose it is.
pub async fn server_that(
    names_itself: bool,
    port: u16,
    key: [u8; 32],
    store: &Path,
) -> Result<ChallengeServer, Box<dyn Error>> {
    let store = BackendType::Filesystem(store.to_string_lossy().into_owned());
    spawn_challenge_server_with(
        Some(port),
        Arc::new(Mutex::new(key)),
        names_itself,
        |builder| {
            let sign_in = PqAuthServerSettings::new(
                OprfSeed::from_bytes([0x5a; 32]),
                KsfParams::FLOOR,
                ThrottlePolicy::RECOMMENDED,
            )
            .and_then(|settings| settings.with_security_key_rp_id(common::pq::RP_ID))
            .expect("the floor parameters are accepted");
            let _ = builder
                .with_backend(store)
                .with_server_misc_settings(ServerMiscSettings {
                    pq_sign_in: Some(sign_in),
                    ..Default::default()
                });
        },
    )
    .await
}

/// `Ok` when the session came back, else why it was given up. The server the account signed up
/// on goes down and one under `key` comes up in its place.
async fn back_after_a_restart_under(
    key: [u8; 32],
) -> Result<Result<(), Option<FailureReason>>, Box<dyn Error>> {
    common::setup_log();
    let kept = support::temp_store();
    let nowhere = "127.0.0.1:1".parse()?;
    let (port, route) = spawn_front(nowhere).await?;
    let first = server(port, PINNED, &kept).await?;
    *route.lock() = first.bound;
    let store = support::temp_store();
    let (agent, _node) = spawn_identity_agent(&store).await?;
    let (mut sink, mut stream) = open(agent).await?;
    create_identity(&mut sink, &mut stream).await?;
    let request_id = Uuid::new_v4();
    common::send(&mut sink, register_identity(request_id, &first, "alice")).await?;
    let cid = signed_in(&mut stream, request_id).await??.cid;

    first.stop().await;
    let second = server(port, key, &kept).await?;
    *route.lock() = second.bound;
    let outcome = support::expect(&mut stream, |response| match response {
        InternalServiceResponse::ServerReconnected(back) if back.cid == cid => Some(Ok(())),
        InternalServiceResponse::ServerReconnectFailed(failed) if failed.cid == cid => {
            Some(Err(failed.reason_code))
        }
        _ => None,
    })
    .await?;
    for dir in [kept, store] {
        let _ = std::fs::remove_dir_all(dir);
    }
    Ok(outcome)
}

#[tokio::test]
async fn the_pinned_server_gets_the_session_back() -> Result<(), Box<dyn Error>> {
    assert_eq!(back_after_a_restart_under(PINNED).await?, Ok(()));
    Ok(())
}

#[tokio::test]
async fn a_server_under_another_key_does_not() -> Result<(), Box<dyn Error>> {
    assert_eq!(
        back_after_a_restart_under([32; 32]).await?,
        Err(Some(FailureReason::ServerIdentityMismatch))
    );
    Ok(())
}
