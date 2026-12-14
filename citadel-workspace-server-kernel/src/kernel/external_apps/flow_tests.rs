//! Contract §2.2-§2.3 end to end through the kernel: an attempt, a fresh sign-in, consent.

use super::attempt::open_attempt;
use super::now_ms;
use super::test_support::*;
use crate::kernel::apps::test_support::Kernel;
use citadel_identity::oauth::Grant;
use citadel_workspace_types::external_apps::ExternalGrant;
use citadel_workspace_types::external_apps_protocol::{
    ExternalAppsRequest as Req, ExternalAppsResponse as Res, GrantOfferState,
};

/// Opens an attempt for `client_id` asking `grants`; the attempt handle and when it was opened.
pub(super) async fn attempt(kernel: &Kernel, client_id: &str, grants: &[Grant]) -> (String, u64) {
    let at = now_ms().unwrap();
    let opened = open_attempt(kernel, &link(client_id, grants), at)
        .await
        .unwrap()
        .expect("opened");
    (opened.attempt, at)
}

pub(super) async fn describe(
    kernel: &Kernel,
    user: &str,
    attempt: &str,
    generation: u64,
    at: u64,
) -> Res {
    ask(
        kernel,
        user,
        Some(connection(generation, at)),
        Req::Describe {
            attempt: attempt.into(),
        },
    )
    .await
}

pub(super) fn ticket(response: &Res) -> String {
    match response {
        Res::Described { view } => view.ticket.clone(),
        other => panic!("{other:?}"),
    }
}

#[tokio::test]
async fn a_fresh_sign_in_consents_and_gets_a_code() {
    let kernel = oauth_workspace().await;
    let client = register(
        &kernel,
        &[ExternalGrant::Profile, ExternalGrant::MembersRead],
    )
    .await;
    let (attempt, at) = attempt(&kernel, &client, &[Grant::Profile, Grant::MembersRead]).await;
    let described = describe(&kernel, "alice", &attempt, 1, at + 1).await;
    let Res::Described { view } = &described else {
        panic!("{described:?}")
    };
    assert_eq!(view.issuer, "acme.example");
    assert_eq!(view.return_origin, ORIGIN);
    assert!(view
        .grants
        .iter()
        .all(|o| o.state == GrantOfferState::Available));
    let chosen = [ExternalGrant::Profile].into_iter().collect();
    let answer = ask(
        &kernel,
        "alice",
        Some(connection(1, at + 1)),
        Req::Authorize {
            ticket: view.ticket.clone(),
            grants: chosen,
        },
    )
    .await;
    let Res::Authorized { code, iss } = answer else {
        panic!("{answer:?}")
    };
    assert!(code.starts_with("cwc_"));
    assert_eq!(iss, "acme.example");
    match ask(&kernel, "alice", None, Req::ListMyGrants).await {
        Res::MyGrants { grants } => {
            assert_eq!(grants.len(), 1);
            assert_eq!(
                grants[0].consented,
                [ExternalGrant::Profile].into_iter().collect()
            );
        }
        other => panic!("{other:?}"),
    }
}

/// The owner's rule (coordinator 2026-12-12): an existing session alone produces no consent.
/// Control: drop the `connected_at_ms <= created_at_ms` refusal in `consent::describe` → red.
#[tokio::test]
async fn an_existing_session_alone_cannot_consent() {
    let kernel = oauth_workspace().await;
    let client = register(&kernel, &[ExternalGrant::Profile]).await;
    let (attempt, at) = attempt(&kernel, &client, &[Grant::Profile]).await;
    let older = describe(&kernel, "alice", &attempt, 1, at.saturating_sub(5_000)).await;
    assert_eq!(reason(&older), Some("stale_session"));
    let same_instant = describe(&kernel, "alice", &attempt, 1, at).await;
    assert_eq!(
        reason(&same_instant),
        Some("attempt_unknown"),
        "the attempt was consumed"
    );
    let (again, at) = self::attempt(&kernel, &client, &[Grant::Profile]).await;
    let tie = describe(&kernel, "alice", &again, 1, at).await;
    assert_eq!(reason(&tie), Some("stale_session"), "a tie is not after");
}

#[tokio::test]
async fn a_request_without_connection_facts_consents_to_nothing() {
    let kernel = oauth_workspace().await;
    let client = register(&kernel, &[ExternalGrant::Profile]).await;
    let (attempt, at) = attempt(&kernel, &client, &[Grant::Profile]).await;
    let none = ask(
        &kernel,
        "alice",
        None,
        Req::Describe {
            attempt: attempt.clone(),
        },
    )
    .await;
    assert_eq!(reason(&none), Some("stale_session"));
    let fresh = describe(&kernel, "alice", &attempt, 1, at + 1).await;
    let ticket = ticket(&fresh);
    let chosen = [ExternalGrant::Profile].into_iter().collect();
    let none = ask(
        &kernel,
        "alice",
        None,
        Req::Authorize {
            ticket,
            grants: chosen,
        },
    )
    .await;
    assert_eq!(reason(&none), Some("stale_session"));
}

/// Control: compare only the CID in `decide::take_ticket` → red.
#[tokio::test]
async fn a_ticket_works_only_on_its_own_connection_and_member_once() {
    let kernel = oauth_workspace().await;
    let client = register(&kernel, &[ExternalGrant::Profile]).await;
    let chosen: std::collections::BTreeSet<_> = [ExternalGrant::Profile].into_iter().collect();
    for (user, generation) in [("alice", 2), ("bob", 1)] {
        let (attempt, at) = attempt(&kernel, &client, &[Grant::Profile]).await;
        let ticket = ticket(&describe(&kernel, "alice", &attempt, 1, at + 1).await);
        let elsewhere = Req::Authorize {
            ticket: ticket.clone(),
            grants: chosen.clone(),
        };
        let answer = ask(
            &kernel,
            user,
            Some(connection(generation, at + 1)),
            elsewhere,
        )
        .await;
        assert_eq!(
            reason(&answer),
            Some("stale_session"),
            "{user} on generation {generation}"
        );
        let burnt = ask(
            &kernel,
            "alice",
            Some(connection(1, at + 1)),
            Req::Authorize {
                ticket,
                grants: chosen.clone(),
            },
        )
        .await;
        assert_eq!(
            reason(&burnt),
            Some("stale_session"),
            "a ticket is single use"
        );
    }
}
