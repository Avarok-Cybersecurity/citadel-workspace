//! What a member's sessions become when the server is asked about their installs again.
//!
//! `ask` stands in for `GrantCache::ask`, whose own answers and timeouts are
//! apps/net/tests/authority.rs's; the sessions are opened through core.rs.

use super::run;
use crate::kernel::apps::net::authority::{KernelGrant, SessionLimits};
use crate::kernel::apps::net::grants::GrantFault;
use crate::kernel::apps::session::core::{self, AppAccount, SessionTransport};
use crate::kernel::apps::session::rules::Refusal;
use crate::kernel::apps::session::{AppSessions, Owner};
use citadel_internal_service_types::{app_session_reason, AppSessionState, SessionStatus};
use std::cell::{Cell, RefCell};

const APP: &str = "work.synchronized.app";
const MEMBER: u64 = 7;
const INSTALL: &str = "0f3a9c2e-aaaa";
const ONE: &str = "one.example";
const TWO: &str = "two.example";

struct SignsIn;

#[async_trait::async_trait]
impl SessionTransport for SignsIn {
    async fn open(&self, account: &AppAccount) -> Result<u64, Refusal> {
        Ok(4000 + u64::from(account.session))
    }
    async fn send(&self, _: u64, _: Vec<u8>) -> Result<(), Refusal> {
        Ok(())
    }
}

fn granting(servers: &[&str], max_msg_bytes: u32) -> KernelGrant {
    KernelGrant {
        app_id: APP.into(),
        hosts: vec![],
        private: false,
        public: false,
        servers: servers.iter().map(|s| s.to_string()).collect(),
        session: Some(SessionLimits {
            max_msg_bytes,
            max_msgs_per_s: 4,
        }),
    }
}

async fn open(sessions: &AppSessions, member_cid: u64, server: &str) -> u32 {
    let owner = Owner {
        member_cid,
        install_id: INSTALL.into(),
        acting_username: "alice@main.work.avarok.net".into(),
    };
    let grant = Ok(Some(granting(&[ONE, TWO], 64)));
    let opened = core::open(sessions, &SignsIn, grant, APP, owner, server).await;
    opened.unwrap().0
}

/// The server's `answer` to a check a change caused; what the windows were told.
async fn checked(
    sessions: &AppSessions,
    answer: Result<Option<KernelGrant>, GrantFault>,
) -> Vec<AppSessionState> {
    let told = RefCell::new(Vec::new());
    assert!(sessions.rechecks.changed(MEMBER), "no check was running");
    let ask = |_| {
        let answer = answer.clone();
        async move { answer }
    };
    run(sessions, MEMBER, ask, |state| told.borrow_mut().push(state)).await;
    told.into_inner()
}

/// Control: keep every entry in `apply_grant` → all four rounds stay held.
#[tokio::test]
async fn a_withdrawn_permission_ends_the_session_with_no_window_open() {
    let another_app = KernelGrant {
        app_id: "another.app".into(),
        ..granting(&[ONE], 64)
    };
    let no_sessions = KernelGrant {
        session: None,
        ..granting(&[ONE], 64)
    };
    let withdrawals = [
        None,
        Some(another_app),
        Some(no_sessions),
        Some(granting(&[], 64)),
    ];
    for answer in withdrawals {
        let sessions = AppSessions::default();
        let mine = open(&sessions, MEMBER, ONE).await;
        let theirs = open(&sessions, 8, ONE).await;
        core::close(&sessions, MEMBER, INSTALL, mine).unwrap();
        let mut over = sessions.when_over(mine).unwrap();
        let told = checked(&sessions, Ok(answer.clone())).await;
        assert_eq!(over.try_recv(), Ok(()), "{answer:?}");
        assert_eq!(sessions.server_cid_of(mine), None);
        assert!(sessions.server_cid_of(theirs).is_some(), "another member's");
        let closed = SessionStatus::Closed {
            reason: app_session_reason::UNGRANTED.to_string(),
        };
        assert_eq!(told.len(), 1);
        assert_eq!((told[0].session, &told[0].state), (mine, &closed));
    }
}

#[tokio::test]
async fn one_server_of_two_withdrawn_ends_that_one_and_the_other_takes_the_new_limits() {
    let sessions = AppSessions::default();
    let one = open(&sessions, MEMBER, ONE).await;
    let two = open(&sessions, MEMBER, TWO).await;
    let told = checked(&sessions, Ok(Some(granting(&[TWO], 8)))).await;
    assert_eq!(told.iter().map(|t| t.session).collect::<Vec<_>>(), [one]);
    assert_eq!(sessions.server_cid_of(one), None);
    let send = |len: usize| sessions.decide_send(MEMBER, INSTALL, two, len);
    assert!(send(8).is_ok());
    assert_eq!(send(9), Err(Refusal::Limit));
}

/// Control: hand `apply_grant` a `None` on a fault → the session ends.
#[tokio::test]
async fn no_answer_keeps_the_session_and_the_next_change_asks_again() {
    let sessions = AppSessions::default();
    let mine = open(&sessions, MEMBER, ONE).await;
    for fault in [GrantFault::Timeout, GrantFault::LinkDown] {
        assert!(checked(&sessions, Err(fault)).await.is_empty());
        assert!(sessions.server_cid_of(mine).is_some());
    }
    assert_eq!(checked(&sessions, Ok(None)).await.len(), 1);
}

#[tokio::test]
async fn a_change_during_a_check_causes_one_more_and_no_second_check() {
    let sessions = AppSessions::default();
    let mine = open(&sessions, MEMBER, ONE).await;
    let asked = Cell::new(0);
    assert!(sessions.rechecks.changed(MEMBER));
    let ask = |_| {
        asked.set(asked.get() + 1);
        let first = asked.get() == 1;
        if first {
            assert!(!sessions.rechecks.changed(MEMBER), "a second check");
            assert!(!sessions.rechecks.changed(MEMBER), "a second check");
        }
        async move { Ok(first.then(|| granting(&[ONE], 64))) }
    };
    run(&sessions, MEMBER, ask, |_| {}).await;
    assert_eq!(asked.get(), 2);
    assert_eq!(sessions.server_cid_of(mine), None);
    assert!(sessions.rechecks.changed(MEMBER), "the check is over");
}

#[tokio::test]
async fn a_session_ended_while_it_signs_in_is_not_answered_as_open() {
    struct Withdrawn<'a>(&'a AppSessions);
    #[async_trait::async_trait]
    impl SessionTransport for Withdrawn<'_> {
        async fn open(&self, _: &AppAccount) -> Result<u64, Refusal> {
            self.0.apply_grant(MEMBER, INSTALL, None);
            Ok(4242)
        }
        async fn send(&self, _: u64, _: Vec<u8>) -> Result<(), Refusal> {
            Ok(())
        }
    }
    let sessions = AppSessions::default();
    let owner = Owner {
        member_cid: MEMBER,
        install_id: INSTALL.into(),
        acting_username: "alice@main.work.avarok.net".into(),
    };
    let grant = Ok(Some(granting(&[ONE], 64)));
    let opened = core::open(&sessions, &Withdrawn(&sessions), grant, APP, owner, ONE).await;
    assert_eq!(opened, Err(Refusal::Session));
    assert!(!sessions.holds_server_cid(4242));
}
