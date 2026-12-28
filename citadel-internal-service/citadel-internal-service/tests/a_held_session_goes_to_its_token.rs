//! A window that has a session is given a token to hold it by, and the session is held once
//! that window presents the token: the page presents it when it has stored it. Once no window
//! has the session, it goes to a connection that presents the token, or the account's sign-in;
//! a claim without either is refused, in words a page from before held sessions reads too. A
//! session whose token was never presented is claimed as any other.

use crate::common::group::recv_until;
use crate::common::multi_window::{
    attach, bob_messages_alice, open_window, password, receives_message, two_connected_accounts,
    Window, ALICE_PASSWORD,
};
use citadel_internal_service_types::{
    AttachProof, ConfigCommand, InternalServiceRequest, InternalServiceResponse, SessionRole,
};
use std::error::Error;
use std::time::Duration;
use uuid::Uuid;

async fn manage(
    window: (
        &tokio::sync::mpsc::UnboundedSender<InternalServiceRequest>,
        &mut tokio::sync::mpsc::UnboundedReceiver<InternalServiceResponse>,
    ),
    management_command: ConfigCommand,
) -> InternalServiceResponse {
    let request_id = Uuid::new_v4();
    let request = InternalServiceRequest::ConnectionManagement {
        request_id,
        management_command,
    };
    window.0.send(request).expect("window open");
    recv_until(window.1, "the answer", |r| match r {
        InternalServiceResponse::SessionAttached(a) => a.request_id == Some(request_id),
        InternalServiceResponse::ConnectionManagementSuccess(s) => s.request_id == Some(request_id),
        InternalServiceResponse::ConnectionManagementFailure(f) => f.request_id == Some(request_id),
        _ => false,
    })
    .await
}

fn hold(session_cid: u64) -> ConfigCommand {
    ConfigCommand::HoldSession { session_cid }
}

fn claim(session_cid: u64) -> ConfigCommand {
    claim_as(session_cid, true)
}

fn claim_as(session_cid: u64, only_if_orphaned: bool) -> ConfigCommand {
    ConfigCommand::ClaimSession {
        session_cid,
        only_if_orphaned,
    }
}

/// The window closes; the agent keeps its sessions.
async fn closes(window: Window) {
    drop(window);
    tokio::time::sleep(Duration::from_millis(500)).await;
}

#[tokio::test]
async fn a_held_session_goes_to_its_token_or_its_sign_in() -> Result<(), Box<dyn Error>> {
    crate::common::setup_log();
    let mut accounts = two_connected_accounts("held.token").await?;
    let (alice, bob) = (accounts.alice.2, accounts.bob.2);

    // A connection the session is not attached to is given no token for it.
    let mut other = open_window(accounts.addr).await?;
    let refused = manage((&other.0, &mut other.1), hold(alice)).await;
    assert!(
        matches!(
            refused,
            InternalServiceResponse::ConnectionManagementFailure(_)
        ),
        "{refused:?}"
    );

    // Alice's window is given a token, presents it as a page that has stored it does, and
    // closes. Bob's is given one and closes before presenting it.
    let mut alices = (accounts.alice.0, accounts.alice.1);
    let held = manage((&alices.0, &mut alices.1), hold(alice)).await;
    let InternalServiceResponse::SessionAttached(held) = held else {
        panic!("the window that has the session could not hold it: {held:?}")
    };
    assert_eq!((held.role, held.token.len()), (SessionRole::Primary, 32));
    let (role, _) = attach(&mut alices, alice, AttachProof::Token(held.token.clone())).await?;
    assert_eq!(role, SessionRole::Primary, "presenting it moves nothing");
    closes(alices).await;
    let asked = manage((&accounts.bob.0, &mut accounts.bob.1), hold(bob)).await;
    assert!(
        matches!(asked, InternalServiceResponse::SessionAttached(_)),
        "{asked:?}"
    );

    // A claim without the token is refused either way it is asked, in the words each kind of
    // claim was refused in before; so is a token the session never gave.
    for (only_if_orphaned, as_before) in [
        (true, "not orphaned"),
        (false, "in use by another connection"),
    ] {
        let refused = manage((&other.0, &mut other.1), claim_as(alice, only_if_orphaned)).await;
        let InternalServiceResponse::ConnectionManagementFailure(refused) = refused else {
            panic!("a held session was claimed without its token: {refused:?}")
        };
        let said = refused.error;
        assert!(said.contains(&format!("Session {alice} is held")), "{said}");
        assert!(said.contains(as_before), "{said}");
    }
    let forged = attach(&mut other, alice, AttachProof::Token(vec![7; 32])).await;
    assert!(forged.is_err(), "{forged:?}");

    // The token brings the session back, and what reaches the account reaches that window.
    let mut back = open_window(accounts.addr).await?;
    let (role, _) = attach(&mut back, alice, AttachProof::Token(held.token.clone())).await?;
    assert_eq!(role, SessionRole::Primary);
    let body = bob_messages_alice(&accounts.bob, alice, "after the token");
    receives_message(&mut back.1, "the returning window", alice, &body).await;

    // A window that kept no token gets in with the account's password.
    closes(back).await;
    let mut fresh = open_window(accounts.addr).await?;
    let (role, _) = attach(&mut fresh, alice, password(ALICE_PASSWORD)).await?;
    assert_eq!(role, SessionRole::Primary);
    let body = bob_messages_alice(&accounts.bob, alice, "after the password");
    receives_message(&mut fresh.1, "the signed-in window", alice, &body).await;

    // Bob's token was never presented: his session is claimed as any other.
    closes((accounts.bob.0, accounts.bob.1)).await;
    let claimed = manage((&other.0, &mut other.1), claim(bob)).await;
    assert!(
        matches!(
            claimed,
            InternalServiceResponse::ConnectionManagementSuccess(_)
        ),
        "a session whose token no page stored was refused to a claim: {claimed:?}"
    );
    Ok(())
}
