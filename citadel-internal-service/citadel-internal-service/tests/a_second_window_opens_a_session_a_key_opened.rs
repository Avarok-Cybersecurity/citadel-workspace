//! A second window opens a session the first one opened with a security key.
//!
//! The agent records a password only when it alone signed the session in, so a session a key
//! helped open had nothing to compare with: "Open here too" said the password did not match,
//! and the sign-in form said it was invalid, whatever was typed, also after the account went
//! back to the password alone. What the agent has not recorded, the server judges
//! (kernel/sign_in/proof.rs), asking for exactly the factors the account's policy asks for.

use crate::identity::spawn_identity_agent;
use crate::restart::{link_events_to_the_end, listener, stop, Door, Host};
use crate::support;
use citadel_internal_service_test_common::pq::{
    spawn_agent, spawn_server, username, Server, PASSWORD,
};
use citadel_internal_service_test_common::pq_accounts::{add_key, password_offer};
use citadel_internal_service_test_common::pq_window::{FakeKey, Offer, Window};
use citadel_internal_service_test_common::setup_log;
use citadel_internal_service_types::{InternalServiceResponse, SignInManagementOp, SignInPolicy};
use std::error::Error;
use std::net::SocketAddr;
use std::time::Duration;

const REFUSED: &str = "did not accept";
const NEEDS_A_KEY: &str = "asks for a security key";
const UNCHECKED: &str = "could not be checked";
/// The link-down reason (sign_in/proof.rs LINK_DOWN), not "the server did not answer".
const RECONNECTING: &str = "reconnecting to its server";

struct Account {
    server: SocketAddr,
    agent: SocketAddr,
    name: String,
    cid: u64,
    key: FakeKey,
    /// The window that opened the session, with the password and the key.
    first: Window,
}

fn both(key: &FakeKey) -> Offer {
    Offer {
        key: Some(key.clone()),
        resume_lifetime_s: Some(3_600),
        ..password_offer()
    }
}

/// An account under `PasswordAndKey`, signed in with both.
async fn opened_with_a_key(
    server: SocketAddr,
    agent: SocketAddr,
) -> Result<Account, Box<dyn Error>> {
    setup_log();
    let (name, key) = (username("keyed"), FakeKey::new(7));
    let mut first = Window::open(agent).await?;
    first.register(server, &name, PASSWORD).await??;
    let cid = first.sign_in(server, &name, &password_offer()).await??;
    first
        .manage(cid, add_key(), Some(PASSWORD), Some(&key))
        .await??;
    let mut account = Account {
        server,
        agent,
        name,
        cid,
        key,
        first,
    };
    account.set(SignInPolicy::PasswordAndKey).await?;
    account.first.disconnect(cid).await?;
    let offer = both(&account.key);
    let opened = account.first.connect(server, &account.name, &offer).await?;
    assert_eq!(opened.challenges.len(), 1, "the key opened the session");
    Ok(account)
}

impl Account {
    async fn set(&mut self, policy: SignInPolicy) -> Result<(), Box<dyn Error>> {
        let op = SignInManagementOp::SetSignInPolicy { policy };
        self.first
            .manage(self.cid, op, Some(PASSWORD), Some(&self.key))
            .await??;
        Ok(())
    }

    async fn second(&self) -> Result<Window, Box<dyn Error>> {
        Window::open(self.agent).await
    }
}

/// "Open here too": whether it joined, or the refusal; and how often it was asked for a key.
async fn join(
    window: &mut Window,
    account: &Account,
    password: Option<&str>,
    key: Option<&FakeKey>,
) -> Result<(Result<(), String>, usize), Box<dyn Error>> {
    let (joined, asked) = window.open_here_too(account.cid, password, key).await?;
    Ok((joined.map(|_| ()), asked))
}

/// The sign-in form: whether it was handed the live session, or the refusal; and the keys asked.
async fn form(
    window: &mut Window,
    account: &Account,
    offer: &Offer,
) -> Result<(Result<(), String>, usize), Box<dyn Error>> {
    let outcome = window.connect(account.server, &account.name, offer).await?;
    let answer = match outcome.response {
        InternalServiceResponse::SessionAlreadyActive(live) if live.cid == account.cid => Ok(()),
        InternalServiceResponse::ConnectFailure(failure) => Err(failure.message),
        other => return Err(format!("not a live session's answer: {other:?}").into()),
    };
    Ok((answer, outcome.challenges.len()))
}

fn refused(answer: &Result<(), String>, why: &str) -> bool {
    matches!(answer, Err(message) if message.contains(why))
}

async fn native() -> Result<Account, Box<dyn Error>> {
    opened_with_a_key(spawn_server(Server::PostQuantum), spawn_agent().await?).await
}

#[tokio::test]
async fn back_on_the_password_alone_the_password_opens_it() -> Result<(), Box<dyn Error>> {
    let mut account = native().await?;
    account.set(SignInPolicy::Password).await?;

    let mut wrong = account.second().await?;
    let key = account.key.clone();
    let (answer, _) = join(&mut wrong, &account, Some("not the password"), Some(&key)).await?;
    assert!(refused(&answer, REFUSED), "{answer:?}");
    let offer = Offer {
        password: Some("not the password".into()),
        ..both(&key)
    };
    let (answer, _) = form(&mut wrong, &account, &offer).await?;
    assert!(
        refused(&answer, "Invalid username or password"),
        "{answer:?}"
    );

    let mut here_too = account.second().await?;
    let joined = join(&mut here_too, &account, Some(PASSWORD), Some(&key)).await?;
    assert_eq!(joined, (Ok(()), 0), "open here too");
    let mut signing_in = account.second().await?;
    let live = form(&mut signing_in, &account, &both(&key)).await?;
    assert_eq!(live, (Ok(()), 0), "the sign-in form");
    Ok(())
}

#[tokio::test]
async fn the_form_opens_it_before_any_window_joined() -> Result<(), Box<dyn Error>> {
    let mut account = native().await?;
    account.set(SignInPolicy::Password).await?;
    let mut window = account.second().await?;
    let live = form(&mut window, &account, &password_offer()).await?;
    assert_eq!(live, (Ok(()), 0));
    Ok(())
}

#[tokio::test]
async fn while_the_account_asks_for_both_only_the_joining_window_is_asked(
) -> Result<(), Box<dyn Error>> {
    let mut account = native().await?;
    let key = account.key.clone();
    let mut second = account.second().await?;

    let (answer, asked) = join(&mut second, &account, Some(PASSWORD), None).await?;
    assert!(refused(&answer, NEEDS_A_KEY), "{answer:?}");
    assert_eq!(asked, 0);
    let wrong_key = FakeKey::new(8);
    let (answer, _) = join(&mut second, &account, Some(PASSWORD), Some(&wrong_key)).await?;
    assert!(refused(&answer, REFUSED), "{answer:?}");
    let (answer, _) = join(&mut second, &account, Some("wrong"), Some(&key)).await?;
    assert!(refused(&answer, REFUSED), "{answer:?}");

    let joined = join(&mut second, &account, Some(PASSWORD), Some(&key)).await?;
    assert_eq!(joined, (Ok(()), 1), "open here too");
    // The windows already in were asked nothing: their next answer is to their own request.
    let cid = account.cid;
    let listed = account
        .first
        .manage(
            cid,
            SignInManagementOp::ListCredentials,
            Some(PASSWORD),
            Some(&key),
        )
        .await?;
    assert!(listed.is_ok(), "{listed:?}");
    assert_eq!(
        account.first.challenges_held(),
        0,
        "the first window was asked"
    );

    // Last: a Connect moves the session, and the windows it was in lose it.
    let mut third = account.second().await?;
    let live = form(&mut third, &account, &both(&key)).await?;
    assert_eq!(live, (Ok(()), 1), "the sign-in form");
    Ok(())
}

#[tokio::test]
async fn a_key_alone_opens_it_and_vouches_for_no_password() -> Result<(), Box<dyn Error>> {
    let mut account = native().await?;
    account.set(SignInPolicy::KeyOnly).await?;
    let key = account.key.clone();
    let mut second = account.second().await?;
    // The account checks no password, so a wrong one typed beside the key is not refused.
    let joined = join(&mut second, &account, Some("never checked"), Some(&key)).await?;
    assert_eq!(joined, (Ok(()), 1));
    let mut third = account.second().await?;
    assert_eq!(
        join(&mut third, &account, None, Some(&key)).await?,
        (Ok(()), 1),
        "with no password at all"
    );

    account.set(SignInPolicy::Password).await?;
    let mut fourth = account.second().await?;
    let (answer, _) = join(&mut fourth, &account, Some("never checked"), None).await?;
    assert!(refused(&answer, REFUSED), "{answer:?}");
    Ok(())
}

/// The server asks a recovery session for nothing, so its yes proves nothing.
#[tokio::test]
async fn nothing_typed_opens_a_recovery_console() -> Result<(), Box<dyn Error>> {
    setup_log();
    let (server, agent) = (spawn_server(Server::PostQuantum), spawn_agent().await?);
    let name = username("console");
    let mut first = Window::open(agent).await?;
    let registered = first.register(server, &name, PASSWORD).await??;
    let offer = Offer {
        recovery_phrase: Some(registered.typed_phrase()),
        ..Default::default()
    };
    let cid = first.sign_in(server, &name, &offer).await??;
    let mut second = Window::open(agent).await?;
    for typed in ["anything", PASSWORD] {
        let (joined, _) = second.open_here_too(cid, Some(typed), None).await?;
        assert!(joined.is_err(), "{typed} opened a recovery console");
    }
    Ok(())
}

#[tokio::test]
async fn while_the_link_is_down_it_says_the_password_was_not_checked() -> Result<(), Box<dyn Error>>
{
    let mut host = Host::new();
    host.resume = Some(Duration::from_secs(86_400));
    let (running, upstream) = host.start(listener()?);
    let door = Door::open(upstream).await?;
    let (agent, _node) = spawn_identity_agent(&support::temp_store()).await?;
    let mut account = opened_with_a_key(door.addr, agent).await?;
    account.set(SignInPolicy::Password).await?;
    stop(running).await;

    let mut second = account.second().await?;
    // The agent notices the dropped link a moment after the server went: the protocol's first
    // heal attempt fails at once against a closed port. A proof sent before that is cut short
    // when the heal begins, not left to wait out the server's answer (25 s), as it once was.
    let went = tokio::time::Instant::now();
    let deadline = went + Duration::from_secs(20);
    let (joined, _) = loop {
        let answer = join(&mut second, &account, Some(PASSWORD), None).await?;
        if refused(&answer.0, UNCHECKED) || tokio::time::Instant::now() > deadline {
            break answer;
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
    };
    assert!(refused(&joined, RECONNECTING), "{joined:?}");
    let noticed = went.elapsed();
    assert!(
        noticed < Duration::from_secs(8),
        "the link down was told after {noticed:?}"
    );
    let asked = tokio::time::Instant::now();
    let (answer, _) = form(&mut second, &account, &password_offer()).await?;
    assert!(refused(&answer, RECONNECTING), "{answer:?}");
    let told = asked.elapsed();
    assert!(
        told < Duration::from_secs(2),
        "a proof during the heal was answered after {told:?}"
    );

    let (_running, upstream) = host.start(listener()?);
    door.lead_to(upstream);
    let events = link_events_to_the_end(&mut account.first, account.cid).await?;
    assert_eq!(events.last().map(String::as_str), Some("reconnected"));
    let joined = join(&mut second, &account, Some(PASSWORD), None).await?;
    assert_eq!(joined, (Ok(()), 0), "once it is back");
    Ok(())
}
