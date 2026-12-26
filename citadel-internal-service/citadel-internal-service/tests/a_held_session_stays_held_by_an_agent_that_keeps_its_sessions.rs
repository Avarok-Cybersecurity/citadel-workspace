//! An agent that keeps its sessions signs them in again when it starts. A
//! session that was held is held from that moment: what is kept of it carries a hash of each of
//! its tokens, never a token. Until a window is back, a claim is refused; the token the page
//! stored joins it, and so does the account's sign-in. A session that was not held is claimed
//! as any other, and so is one kept before there were hashes to keep.
//!
//! A window whose page lost its token gets in with what the account's sign-in asks for, a
//! security key included.

use crate::agent_process::AgentProcess;
use crate::restart::{listener, Host};
use crate::support::{spawn_agent_keeping, temp_store};
use citadel_internal_service::kernel::kept_sessions::{MemoryShelf, SessionShelf};
use citadel_internal_service_test_common::pq::{
    spawn_agent, spawn_server, username, Server, PASSWORD,
};
use citadel_internal_service_test_common::pq_accounts::{account, password_offer};
use citadel_internal_service_test_common::pq_window::{FakeKey, Offer, Window, WAIT};
use citadel_internal_service_test_common::setup_log;
use citadel_internal_service_types::{
    AttachProof, ConfigCommand, InternalServiceRequest, InternalServiceResponse, SessionRole,
    SignInPolicy,
};
use std::error::Error;
use std::net::SocketAddr;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;
use uuid::Uuid;

const DAY: Duration = Duration::from_secs(86_400);

/// The answer to a session command: the token and role of a join, `None` of a claim that
/// succeeded, or the refusal.
async fn manage(
    window: &mut Window,
    management_command: ConfigCommand,
) -> Result<Result<Option<(SessionRole, Vec<u8>)>, String>, Box<dyn Error>> {
    let request_id = Uuid::new_v4();
    window
        .send(InternalServiceRequest::ConnectionManagement {
            request_id,
            management_command,
        })
        .await?;
    Ok(match window.next_of(request_id).await? {
        InternalServiceResponse::SessionAttached(joined) => Ok(Some((joined.role, joined.token))),
        InternalServiceResponse::ConnectionManagementSuccess(_) => Ok(None),
        InternalServiceResponse::ConnectionManagementFailure(refused) => Err(refused.error),
        other => return Err(format!("not a session command's answer: {other:?}").into()),
    })
}

fn claim(session_cid: u64, only_if_orphaned: bool) -> ConfigCommand {
    ConfigCommand::ClaimSession {
        session_cid,
        only_if_orphaned,
    }
}

fn with_token(session_cid: u64, token: &[u8]) -> ConfigCommand {
    ConfigCommand::AttachSession {
        session_cid,
        proof: AttachProof::Token(token.to_vec()),
        security_key: false,
    }
}

/// The window asks that its session be held and is given a token.
async fn token_to_hold_by(window: &mut Window, cid: u64) -> Result<Vec<u8>, Box<dyn Error>> {
    let hold = ConfigCommand::HoldSession { session_cid: cid };
    let (_, token) = manage(window, hold).await??.ok_or("no token")?;
    Ok(token)
}

/// As a page that has stored its token: asks, and presents what it was given.
async fn holds(window: &mut Window, cid: u64) -> Result<Vec<u8>, Box<dyn Error>> {
    let token = token_to_hold_by(window, cid).await?;
    manage(window, with_token(cid, &token)).await??;
    Ok(token)
}

/// A claim without a token is refused, either way it is asked.
async fn is_refused_to_a_claim(window: &mut Window, cid: u64) -> Result<(), Box<dyn Error>> {
    for (only_if_orphaned, as_before) in [
        (true, "not orphaned"),
        (false, "in use by another connection"),
    ] {
        let said = manage(window, claim(cid, only_if_orphaned))
            .await?
            .expect_err("a held session was claimed without its token");
        assert!(said.contains(&format!("Session {cid} is held")), "{said}");
        assert!(said.contains(as_before), "{said}");
    }
    Ok(())
}

async fn closes(window: Window) {
    drop(window);
    tokio::time::sleep(Duration::from_millis(500)).await;
}

/// A new account on `server`, signed in to stay signed in: its agent keeps the session.
async fn signed_in_to_stay(window: &mut Window, server: SocketAddr) -> Result<u64, Box<dyn Error>> {
    let name = username("held");
    window.register(server, &name, PASSWORD).await??;
    let offer = Offer {
        resume_lifetime_s: Some(3_600),
        ..password_offer()
    };
    Ok(window.sign_in(server, &name, &offer).await??)
}

async fn start(
    store: &Path,
    shelf: &Arc<MemoryShelf>,
) -> Result<(SocketAddr, AgentProcess), Box<dyn Error>> {
    let (store, shelf) = (store.to_path_buf(), shelf.clone());
    AgentProcess::start(move || async move { spawn_agent_keeping(&store, shelf).await }).await
}

/// What the shelf keeps of `cid`, once it says whether the session is held.
async fn kept_of(
    shelf: &MemoryShelf,
    cid: u64,
    held: bool,
) -> Result<serde_json::Value, Box<dyn Error>> {
    let reads = async {
        loop {
            let records = shelf.load_all().await.expect("a shelf in memory reads");
            let record = records.iter().find(|(kept, _)| *kept == cid);
            let value = record.and_then(|(_, bytes)| serde_json::from_slice(bytes).ok());
            match value {
                Some(value) if has_hashes(&value) == held => return value,
                _ => tokio::time::sleep(Duration::from_millis(20)).await,
            }
        }
    };
    Ok(tokio::time::timeout(WAIT, reads).await?)
}

fn has_hashes(record: &serde_json::Value) -> bool {
    record.get("held_tokens").is_some()
}

/// The first answer to a claim of `cid` once the restarted agent has signed it in again.
async fn claim_once_signed_in(
    window: &mut Window,
    cid: u64,
) -> Result<Result<(), String>, Box<dyn Error>> {
    let deadline = tokio::time::Instant::now() + WAIT;
    loop {
        match manage(window, claim(cid, true)).await? {
            Err(said) if said.contains("not found") && tokio::time::Instant::now() < deadline => {
                tokio::time::sleep(Duration::from_millis(100)).await
            }
            answer => return Ok(answer.map(|_| ())),
        }
    }
}

#[tokio::test]
async fn it_goes_to_its_token_or_its_sign_in_and_to_no_claim() -> Result<(), Box<dyn Error>> {
    setup_log();
    let mut host = Host::new();
    host.resume = Some(DAY);
    let (_server, server) = host.start(listener()?);
    let (store, shelf) = (temp_store(), Arc::new(MemoryShelf::default()));

    let (agent, process) = start(&store, &shelf).await?;
    let mut window = Window::open(agent).await?;
    let held = signed_in_to_stay(&mut window, server).await?;
    let asked = signed_in_to_stay(&mut window, server).await?;
    let plain = signed_in_to_stay(&mut window, server).await?;
    let token = holds(&mut window, held).await?;
    // Its page closed before it had stored the token it asked for.
    let _never_presented = token_to_hold_by(&mut window, asked).await?;

    // What is kept of the held session names a hash for its token, and nowhere the token; of
    // the others, nothing about tokens.
    let kept = kept_of(&shelf, held, true).await?;
    let hashes = kept["held_tokens"].as_array().expect("a list");
    assert_eq!(hashes.len(), 1, "{kept}");
    assert_ne!(
        hashes[0],
        serde_json::json!(token),
        "the token itself was kept"
    );
    for cid in [asked, plain] {
        let _ = kept_of(&shelf, cid, false).await?;
    }
    drop(window);
    process.exit().await?;

    let (agent, _process) = start(&store, &shelf).await?;
    let mut other = Window::open(agent).await?;
    // The sessions nobody held are claimed as any other.
    for cid in [plain, asked] {
        let claimed = claim_once_signed_in(&mut other, cid).await?;
        assert_eq!(claimed, Ok(()), "a session that was not held");
    }
    let first = claim_once_signed_in(&mut other, held).await?;
    assert!(
        first.is_err(),
        "a held session was claimed after the restart"
    );
    is_refused_to_a_claim(&mut other, held).await?;
    let forged = manage(&mut other, with_token(held, &[7; 32])).await?;
    assert!(forged.is_err(), "{forged:?}");

    // The token the page stored before the restart joins it.
    let mut back = Window::open(agent).await?;
    let joined = manage(&mut back, with_token(held, &token)).await??;
    assert_eq!(joined.map(|(role, _)| role), Some(SessionRole::Primary));
    closes(back).await;

    // It is held still; a page that kept no token signs in.
    is_refused_to_a_claim(&mut other, held).await?;
    let mut fresh = Window::open(agent).await?;
    let (joined, _) = fresh.open_here_too(held, Some(PASSWORD), None).await?;
    assert_eq!(joined.map(|joined| joined.role), Ok(SessionRole::Primary));
    let _ = std::fs::remove_dir_all(&store);
    Ok(())
}

#[tokio::test]
async fn a_page_that_lost_its_token_gets_in_with_the_accounts_key() -> Result<(), Box<dyn Error>> {
    setup_log();
    let (server, agent) = (spawn_server(Server::PostQuantum), spawn_agent().await?);
    let key = FakeKey::new(7);
    let mut window = Window::open(agent).await?;
    let made = account(&mut window, server, SignInPolicy::KeyOnly, &key).await?;
    let offer = Offer {
        key: Some(key.clone()),
        password: None,
        ..Default::default()
    };
    let cid = window.sign_in(server, &made.username, &offer).await??;
    let _stored_then_lost = holds(&mut window, cid).await?;
    closes(window).await;

    let mut fresh = Window::open(agent).await?;
    is_refused_to_a_claim(&mut fresh, cid).await?;
    let (joined, asked) = fresh.open_here_too(cid, None, Some(&key)).await?;
    assert_eq!(joined.map(|joined| joined.role), Ok(SessionRole::Primary));
    assert_eq!(asked, 1, "the key was asked for once");
    Ok(())
}
