//! A device left behind by a recovery is told its sign-in is refused, not asked for a key.
//!
//! Recovering an account with its phrase keeps the device that did it and no other. One that
//! still holds its old copy has the right password and the right key, and neither is looked at.
//! The page recognises the server's words (src/lib/sign-in/refused-device.ts) and offers to
//! sign the device in with another one, so they are pinned here.

use crate::identity::spawn_identity_agent;
use crate::support;
use citadel_internal_service_test_common::pq::{spawn_server, username, Server, PASSWORD};
use citadel_internal_service_test_common::pq_accounts::{add_key, password_offer};
use citadel_internal_service_test_common::pq_window::{FakeKey, Offer, Window};
use citadel_internal_service_test_common::setup_log;
use citadel_internal_service_types::{InternalServiceResponse, SignInManagementOp, SignInPolicy};
use std::error::Error;

const REFUSED: &str = "The server refused this connect";

#[tokio::test]
async fn after_the_account_was_recovered_elsewhere() -> Result<(), Box<dyn Error>> {
    setup_log();
    let server = spawn_server(Server::PostQuantum);
    let (old_agent, _old) = spawn_identity_agent(&support::temp_store()).await?;
    let (new_agent, _new) = spawn_identity_agent(&support::temp_store()).await?;
    let (name, key) = (username("left"), FakeKey::new(3));

    let mut old = Window::open(old_agent).await?;
    let registered = old.register(server, &name, PASSWORD).await??;
    let cid = old.sign_in(server, &name, &password_offer()).await??;
    old.manage(cid, add_key(), Some(PASSWORD), Some(&key))
        .await??;
    let both = SignInManagementOp::SetSignInPolicy {
        policy: SignInPolicy::PasswordAndKey,
    };
    old.manage(cid, both, Some(PASSWORD), Some(&key)).await??;
    old.disconnect(cid).await?;

    let mut new = Window::open(new_agent).await?;
    let phrase = registered.phrase.0.join(" ");
    let recovered = new.recover(server, &name, &phrase, "new desktop").await?;
    assert_eq!(recovered.recovered_cid, Some(cid));

    let offer = Offer {
        key: Some(key.clone()),
        ..password_offer()
    };
    let outcome = old.connect(server, &name, &offer).await?;
    let InternalServiceResponse::ConnectFailure(failure) = outcome.response else {
        return Err(format!("not refused: {:?}", outcome.response).into());
    };
    assert!(failure.message.contains(REFUSED), "{}", failure.message);
    assert_eq!(outcome.challenges.len(), 0, "asked for a key");
    Ok(())
}
