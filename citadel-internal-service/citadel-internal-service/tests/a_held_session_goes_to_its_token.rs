//! A window that holds a session is given a token for it. Once no window has the session, it
//! goes to a connection that presents the token, or the account's sign-in; a claim without
//! either is refused. A session no window holds is claimed as before.

use crate::common::multi_window::{
    attach, bob_messages_alice, open_window, password, receives_message, two_connected_accounts,
    Window, ALICE_PASSWORD,
};
use crate::common::group::recv_until;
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
    ConfigCommand::ClaimSession {
        session_cid,
        only_if_orphaned: true,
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

    // Alice's window holds her session, and closes.
    let held = manage((&accounts.alice.0, &mut accounts.alice.1), hold(alice)).await;
    let InternalServiceResponse::SessionAttached(held) = held else {
        panic!("the window that has the session could not hold it: {held:?}")
    };
    assert_eq!((held.role, held.token.len()), (SessionRole::Primary, 32));
    closes((accounts.alice.0, accounts.alice.1)).await;

    // A claim without the token is refused, as is a token the session never gave.
    let refused = manage((&other.0, &mut other.1), claim(alice)).await;
    assert!(
        matches!(
            refused,
            InternalServiceResponse::ConnectionManagementFailure(_)
        ),
        "a held session was claimed without its token: {refused:?}"
    );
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

    // Bob's window held nothing: his session is claimed as before.
    closes((accounts.bob.0, accounts.bob.1)).await;
    let claimed = manage((&other.0, &mut other.1), claim(bob)).await;
    assert!(
        matches!(
            claimed,
            InternalServiceResponse::ConnectionManagementSuccess(_)
        ),
        "{claimed:?}"
    );
    Ok(())
}
