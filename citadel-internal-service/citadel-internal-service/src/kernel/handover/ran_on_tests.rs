//! The installed agent's lease runs out while the agent runs on, because no copy is asked for or
//! each one is refused (lend_rules.rs). A browser goes on alone with its older copy meanwhile and
//! gives it back: what the agent wrote since stays, and what it ended stays ended.

use super::super::super::manifest::{digest, RecordDigest};
use super::super::super::ports::Stored;
use super::several_accounts::{queued, queues};
use super::*;
use parking_lot::Mutex;

const TAKE: LeaseIntent = LeaseIntent::TakeLease { ttl_ms: TTL };
const SESSION: AccountRecordKey = AccountRecordKey::KeptSession { cid: ALICE };

/// The sessions of one process, which knows which of them it ended.
#[derive(Default)]
struct Sessions {
    live: Mutex<Stored>,
    ended: Mutex<bool>,
}

#[async_trait::async_trait]
impl RecordPort for Sessions {
    fn owns(&self, key: AccountRecordKey) -> bool {
        matches!(key, AccountRecordKey::KeptSession { .. })
    }
    async fn stored(&self) -> Result<Stored, Refusal> {
        Ok(self.live.lock().clone())
    }
    async fn write(
        &self,
        key: AccountRecordKey,
        bytes: Option<Vec<u8>>,
    ) -> Result<RecordDigest, Refusal> {
        let of = digest(bytes.as_deref());
        *self.ended.lock() = bytes.is_none();
        match bytes {
            Some(bytes) => drop(self.live.lock().insert(key, bytes)),
            None => drop(self.live.lock().remove(&key)),
        }
        Ok(of)
    }
    fn absent_but_not_removed(&self, _key: AccountRecordKey) -> bool {
        !*self.ended.lock()
    }
}

async fn both() -> (Agent, Agent, Arc<Sessions>) {
    let (mut installed, mut browser) = (agent(InstalledAgent).await, agent(InPageAgent).await);
    let sessions = Arc::new(Sessions::default());
    installed.side.ports.push(sessions.clone());
    browser.side.ports.push(Arc::new(Sessions::default()));
    installed.has(ALICE, &[1]).await;
    let _live = sessions.write(SESSION, Some(b"in".to_vec())).await.unwrap();
    installed.takes_the_lease(1).await;
    let (copy, _) = installed.lend(2).await.unwrap();
    let _taken = browser.follows(copy, 3).await.unwrap();
    (installed, browser, sessions)
}

async fn writes(agent: &Agent, what: &str) {
    let what = what.as_bytes().to_vec();
    let put = agent
        .accounts
        .store_byte_map_value(ALICE, 0, "chat", "said", what);
    let _before = put.await.unwrap();
}

/// Twice, as a page asks: what the first one leaves stays with the second.
async fn gives_back(installed: &Agent, browser: &Agent) {
    let given = browser.went_on(ALICE).await;
    for now in [LAPSED + 2, LAPSED + 3 + 2 * TTL] {
        let given = given.clone();
        let taken = installed.side.take_in(given, TAKE, now, &NOBODY).await;
        let written = taken.unwrap().written;
        assert!(!written.contains(&KEY), "{written:?}");
    }
}

#[tokio::test]
async fn what_the_agent_wrote_since_stays_and_what_was_still_to_be_sent_is_added() {
    let (installed, browser, _) = both().await;
    writes(&installed, "since").await;
    queues(&browser, 1, b"from the browser").await;
    gives_back(&installed, &browser).await;
    assert_eq!(installed.said(ALICE).await.as_deref(), Some(&b"since"[..]));
    assert_eq!(queued(&installed).await, [b"from the browser".to_vec()]);
    let (copy, _) = installed.lend(LAPSED + 4 + 2 * TTL).await.unwrap();
    let _taken = browser.follows(copy, LAPSED + 5 + 2 * TTL).await.unwrap();
    assert_eq!(browser.said(ALICE).await.as_deref(), Some(&b"since"[..]));
}

#[tokio::test]
async fn an_account_removed_since_does_not_come_back() {
    let (installed, browser, _) = both().await;
    installed.side.remove_account(ALICE).await.unwrap();
    gives_back(&installed, &browser).await;
    let here = installed.accounts.cid_is_registered(ALICE).await;
    assert!(!here.unwrap());
    let (copy, _) = installed.lend(LAPSED + 4 + 2 * TTL).await.unwrap();
    let _taken = browser.follows(copy, LAPSED + 5 + 2 * TTL).await.unwrap();
    let there = browser.accounts.cid_is_registered(ALICE).await;
    assert!(!there.unwrap(), "the browser removes its copy");
}

#[tokio::test]
async fn a_session_ended_since_stays_ended() {
    let (installed, browser, sessions) = both().await;
    writes(&installed, "since").await;
    let _none = sessions.write(SESSION, None).await.unwrap();
    let advanced = Some(b"in, and advanced".to_vec());
    let port = browser.side.port(SESSION).unwrap();
    let _digest = port.write(SESSION, advanced).await.unwrap();
    gives_back(&installed, &browser).await;
    assert!(sessions.live.lock().is_empty());
}

#[tokio::test]
async fn where_the_agent_wrote_nothing_since_the_browsers_is_taken() {
    let (installed, browser, _) = both().await;
    let given = browser.went_on(ALICE).await;
    let taken = installed.takes(given, LAPSED + 2).await;
    assert!(taken.written.contains(&KEY), "{:?}", taken.written);
    assert_eq!(installed.said(ALICE).await.as_deref(), Some(&b"hi"[..]));
}

/// What it wrote before it stopped is older than what the browser did while it was away.
#[tokio::test]
async fn an_agent_that_stopped_takes_what_the_browser_did_since() {
    let (installed, browser, sessions) = both().await;
    writes(&installed, "before it stopped").await;
    sessions.live.lock().clear();
    let given = browser.went_on(ALICE).await;
    installed.side.restarted(LAPSED + 2).await.unwrap();
    let taken = installed.takes(given, LAPSED + 3).await;
    assert!(taken.written.contains(&KEY), "{:?}", taken.written);
    assert_eq!(installed.said(ALICE).await.as_deref(), Some(&b"hi"[..]));
    assert!(sessions.live.lock().contains_key(&SESSION));
}
