//! A recovery's window is reloaded while its session is open: the phrase typed again gives the
//! session back. The account is not recovered a second time, no single-use token is spent, and a
//! window with another phrase gets nothing.

use crate::support::{start_agent_process, temp_store};
use citadel_internal_service_test_common::pq::{
    spawn_agent, spawn_guarded_server, spawn_server, username, Server, GOOD_TOKEN, PASSWORD,
};
use citadel_internal_service_test_common::pq_window::Window;
use citadel_internal_service_test_common::setup_log;
use citadel_internal_service_types::{SignInManagementOp, SignInManagementOutcome};
use citadel_sdk::prelude::RecoverySeed;
use std::error::Error;

fn another_phrase() -> String {
    RecoverySeed::from_bytes([3; 32]).words().join(" ")
}

#[tokio::test]
async fn the_phrase_typed_again_gives_the_recovery_back() -> Result<(), Box<dyn Error>> {
    setup_log();
    let server = spawn_guarded_server();
    let mut first = Window::open(spawn_agent().await?).await?;
    let user = username("reload");
    let registered = first
        .register_admitted(server, &user, PASSWORD, Some(GOOD_TOKEN))
        .await?
        .map_err(|(message, _)| message)?;
    let typed = registered.typed_phrase();

    let agent = spawn_agent().await?;
    let mut window = Window::open(agent).await?;
    // Twice, each with its token: the recovery, then the sign-in after it.
    for _ in 0..2 {
        let _ = window
            .recover_admitted(server, &user, &typed, "Laptop", Some(GOOD_TOKEN))
            .await?;
    }
    drop(window);

    // No token now: one would be asked for if the server were dialled.
    let mut reloaded = Window::open(agent).await?;
    let wrong = reloaded
        .recover(server, &user, &another_phrase(), "Laptop")
        .await?;
    assert!(wrong.sign_in.is_err(), "another phrase opened the recovery");
    let back = reloaded
        .recover(server, &user, &typed.to_uppercase(), "Laptop")
        .await?;
    assert_eq!(back.recovered_cid, None, "the account was recovered again");
    assert_eq!(back.sign_in?, registered.cid);
    let listed = reloaded.manage(
        registered.cid,
        SignInManagementOp::ListCredentials,
        None,
        None,
    );
    assert!(matches!(
        listed.await??,
        SignInManagementOutcome::Credentials { .. }
    ));
    Ok(())
}

#[tokio::test]
async fn wrong_phrases_are_counted_and_a_new_phrase_replaces_the_old() -> Result<(), Box<dyn Error>>
{
    setup_log();
    let server = spawn_server(Server::PostQuantum);
    let agent = spawn_agent().await?;
    let mut window = Window::open(agent).await?;
    let user = username("reload");
    let registered = window.register(server, &user, PASSWORD).await??;
    let old = registered.typed_phrase();
    let cid = window
        .recover(server, &user, &old, "Laptop")
        .await?
        .sign_in?;
    let replaced = window.manage(
        cid,
        SignInManagementOp::RegenerateRecoveryPhrase,
        None,
        None,
    );
    let SignInManagementOutcome::RecoveryPhrase(words) = replaced.await?? else {
        return Err("no new phrase".into());
    };

    // Each on a connection of its own: the tries are the account's.
    let refused = |typed: String| {
        let user = user.clone();
        async move {
            let mut other = Window::open(agent).await?;
            let tried = other.recover(server, &user, &typed, "Laptop").await?;
            let refusal = tried
                .sign_in
                .expect_err("a wrong phrase opened the recovery");
            Ok::<_, Box<dyn Error>>(refusal)
        }
    };
    let new = words.0.join(" ");
    let mut reloaded = Window::open(agent).await?;
    let back = reloaded.recover(server, &user, &new, "Laptop").await?;
    assert_eq!(back.sign_in?, cid);

    assert!(!refused(old).await?.contains("Too many"));
    for _ in 0..4 {
        assert!(!refused(another_phrase()).await?.contains("Too many"));
    }
    assert!(refused(new).await?.contains("Too many"));
    Ok(())
}

/// A phone's browser drops the whole tab, and the page's agent with it.
#[tokio::test]
async fn an_agent_started_again_recovers_with_the_phrase() -> Result<(), Box<dyn Error>> {
    setup_log();
    let server = spawn_server(Server::PostQuantum);
    let store = temp_store();
    let (agent, process) = start_agent_process(&store).await?;
    let mut window = Window::open(agent).await?;
    let user = username("reload");
    let registered = window.register(server, &user, PASSWORD).await??;
    let typed = registered.typed_phrase();
    window
        .recover(server, &user, &typed, "Phone")
        .await?
        .sign_in?;
    process.exit().await?;

    let (agent, _process) = start_agent_process(&store).await?;
    let back = Window::open(agent)
        .await?
        .recover(server, &user, &typed, "Phone")
        .await?;
    assert_eq!(back.recovered_cid, None);
    assert_eq!(back.sign_in?, registered.cid);
    Ok(())
}
