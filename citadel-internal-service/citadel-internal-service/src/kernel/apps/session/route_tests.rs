//! When following an account ends, and whether the account is then to be signed out.

use super::{follow, sign_out};
use crate::kernel::apps::net::authority::{KernelGrant, SessionLimits};
use crate::kernel::apps::net::grants::GrantFault;
use crate::kernel::apps::session::account_turn::OPEN_WAITS;
use crate::kernel::apps::session::core::{self, AppAccount, SessionTransport};
use crate::kernel::apps::session::rules::Refusal;
use crate::kernel::apps::session::{AppSessions, Owner};
use citadel_internal_service_types::{InternalServiceResponse, ServerReconnected};
use futures::FutureExt;
use parking_lot::Mutex;
use std::cell::Cell;
use tokio::sync::mpsc::unbounded_channel;
use tokio::sync::oneshot;

fn response() -> InternalServiceResponse {
    InternalServiceResponse::ServerReconnected(ServerReconnected {
        cid: 1,
        request_id: None,
    })
}

/// Control: take `biased` out → a waiting response is delivered in about half the rounds.
#[tokio::test]
async fn a_response_waiting_when_the_session_ends_does_not_keep_the_account_signed_in() {
    for _ in 0..200 {
        let (tx, rx) = unbounded_channel();
        let (end, over) = oneshot::channel();
        tx.send(response()).unwrap();
        end.send(()).unwrap();
        let mut delivered = 0;
        let sign_out = follow(rx, Some(over), |_| {
            delivered += 1;
            false
        })
        .await;
        assert!(sign_out);
        assert_eq!(delivered, 0);
    }
}

/// The entry is gone before the route is told: the response arrives in between.
#[tokio::test]
async fn a_response_that_finds_no_session_waits_to_hear_why() {
    for (ended, sign_out) in [(true, true), (false, false)] {
        let (tx, rx) = unbounded_channel();
        let (end, over) = oneshot::channel();
        let mut end = Some(end);
        tx.send(response()).unwrap();
        let followed = follow(rx, Some(over), |_| {
            let end = end.take().unwrap();
            if ended {
                end.send(()).unwrap();
            }
            false
        });
        assert_eq!(followed.await, sign_out, "ended: {ended}");
    }
}

#[tokio::test]
async fn a_session_over_before_it_was_followed_is_signed_out() {
    let (_tx, rx) = unbounded_channel();
    assert!(follow(rx, None, |_| true).await);
}

#[tokio::test]
async fn an_account_whose_link_ended_needs_no_sign_out() {
    let (tx, rx) = unbounded_channel();
    let (_end, over) = oneshot::channel();
    tx.send(response()).unwrap();
    drop(tx);
    let mut delivered = 0;
    let sign_out = follow(rx, Some(over), |_| {
        delivered += 1;
        true
    });
    assert!(!sign_out.await);
    assert_eq!(delivered, 1);
}

const ACCOUNT: u64 = 4242;
const SERVER: &str = "synchronized.work";

fn owner() -> Owner {
    Owner {
        member_cid: 7,
        install_id: "0f3a9c2e-aaaa".into(),
        acting_username: "alice@main.work.avarok.net".into(),
    }
}

fn grant() -> Result<Option<KernelGrant>, GrantFault> {
    Ok(Some(KernelGrant {
        app_id: "app".into(),
        hosts: vec![],
        private: false,
        public: false,
        servers: vec![SERVER.into()],
        session: Some(SessionLimits {
            max_msg_bytes: 64,
            max_msgs_per_s: 4,
        }),
    }))
}

/// Signs in once the test says how.
struct SignsInWhenTold(Mutex<Option<oneshot::Receiver<Result<u64, Refusal>>>>);

#[async_trait::async_trait]
impl SessionTransport for SignsInWhenTold {
    async fn open(&self, _: &AppAccount) -> Result<u64, Refusal> {
        let told = self.0.lock().take().unwrap();
        told.await.unwrap()
    }
    async fn send(&self, _: u64, _: Vec<u8>) -> Result<(), Refusal> {
        Ok(())
    }
}

/// The member signed out and in again and the app opened at once: the sign-out of the session
/// that ended comes while the new one signs in to the same account.
///
/// Control: take the turn out of `sign_out` → the account is signed out under the new session.
#[tokio::test]
async fn an_account_a_new_session_is_signing_in_to_is_signed_out_only_if_that_fails() {
    for (sign_in, closes) in [(Ok(ACCOUNT), 0), (Err(Refusal::IdentityLocked), 1)] {
        let sessions = AppSessions::default();
        let (tell, told) = oneshot::channel();
        let transport = SignsInWhenTold(Mutex::new(Some(told)));
        let open = core::open(&sessions, &transport, grant(), "app", owner(), SERVER);
        tokio::pin!(open);
        assert!(open.as_mut().now_or_never().is_none(), "signing in");

        let ended = AppAccount {
            owner: owner(),
            session: 0,
            server: SERVER.into(),
        };
        let closed = Cell::new(0);
        let close = || async { closed.set(closed.get() + 1) };
        let leaving = sign_out(&sessions, &ended, ACCOUNT, close);
        tokio::pin!(leaving);
        assert!(leaving.as_mut().now_or_never().is_none(), "waits its turn");

        let opens = sign_in.is_ok();
        tell.send(sign_in).unwrap();
        assert_eq!(open.await.is_ok(), opens);
        leaving.await;
        assert_eq!(closed.get(), closes);
    }
}

/// Control: wait for the turn without `timeout` → the open is never answered.
#[tokio::test(start_paused = true)]
async fn an_open_whose_turn_does_not_come_is_refused_and_can_be_tried_again() {
    let sessions = AppSessions::default();
    let (tell, told) = oneshot::channel();
    let transport = SignsInWhenTold(Mutex::new(Some(told)));
    let open = || core::open(&sessions, &transport, grant(), "app", owner(), SERVER);
    let turn = sessions.turns.take(&owner().install_id, SERVER).await;
    let began = tokio::time::Instant::now();
    assert!(matches!(open().await, Err(Refusal::Unavailable(_))));
    assert_eq!(began.elapsed(), OPEN_WAITS);
    drop(turn);
    tell.send(Ok(ACCOUNT)).unwrap();
    assert_eq!(open().await.unwrap().1, ACCOUNT);
}
