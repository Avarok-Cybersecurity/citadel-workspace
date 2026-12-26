//! The move as the page makes it, between two stores: the standby's, read through the SDK's
//! backend as in a browser, and the installed agent's engine.

use super::give::{give, AGENT};
use super::take::{take, Slot};
use crate::kernel::conversations::engine::store;
use crate::kernel::conversations::engine_fake::{FakeAgent, ME, PEER};
use crate::kernel::conversations::kv::{ConversationKv, KvResult, MemoryKv, Written};
use crate::kernel::conversations::store::Store;
use crate::kernel::conversations::store_merge::records_of;
use crate::kernel::conversations::two_agents::heard;
use crate::kernel::conversations::Engine;
use crate::kernel::kept_files::accounts::Accounts;
use async_trait::async_trait;
use citadel_internal_service_types::{
    ConversationEventKind, KeptConversation, KeptMessagesAnswer, KeptMessagesStep,
    KeptMessagesTaken,
};
use citadel_io::tokio::sync::mpsc::UnboundedSender;
use citadel_sdk::prelude::{ObjectTransferStatus, VirtualObjectMetadata};
use citadel_user::backend::ObjectGroups;
use futures::future::BoxFuture;
use std::sync::Arc;

const CONVERSATION: KeptConversation = KeptConversation {
    cid: ME,
    peer_cid: PEER,
};

/// The browser: one account, and its own bucket.
#[derive(Default)]
struct Browser(Arc<MemoryKv>);

#[async_trait]
impl Accounts for Browser {
    async fn own(&self) -> Result<Vec<u64>, String> {
        Ok(vec![ME])
    }
    fn ledger(&self, cid: u64) -> Box<dyn ConversationKv> {
        assert_eq!(cid, AGENT, "conversations are in the agent's own bucket");
        Box::new(self.0.clone())
    }
    async fn store(
        &self,
        _: ObjectGroups,
        _: &VirtualObjectMetadata,
        _: UnboundedSender<ObjectTransferStatus>,
    ) -> Result<(), String> {
        Err("no files here".into())
    }
}

impl Browser {
    fn store(&self) -> Store<'_> {
        Store {
            kv: &self.0,
            own: ME,
        }
    }

    async fn hears(&self, ids: std::ops::Range<usize>) {
        let s = self.store();
        for at in ids {
            let mut message = heard(&format!("{at:05}"), at as f64);
            message.content = "said ".repeat(1600);
            let stored = s.append(PEER, &message, None, at as f64);
            assert!(stored.await.unwrap().is_some());
        }
    }

    async fn asked(&self, step: KeptMessagesStep) -> KeptMessagesAnswer {
        give(self, step).await.unwrap()
    }

    async fn kept(&self) -> Vec<KeptConversation> {
        match self.asked(KeptMessagesStep::List).await {
            KeptMessagesAnswer::Conversations(kept) => kept,
            other => panic!("{other:?}"),
        }
    }
}

/// The installed agent, and the conversation on its way to it.
#[derive(Default)]
struct Installed {
    agent: FakeAgent,
    engine: Engine,
    slot: Slot,
}

impl Installed {
    /// Carries the conversation over as the page does; stops after `parts` of it. What was taken.
    async fn takes(&self, from: &Browser, parts: usize) -> KvResult<Option<Vec<u8>>> {
        let mut next = 0;
        for _ in 0..parts {
            let step = KeptMessagesStep::Read {
                conversation: CONVERSATION,
                from: next,
            };
            let KeptMessagesAnswer::Records { records, sha256 } = from.asked(step).await else {
                panic!("not records");
            };
            let (slot, engine, io) = (&self.slot, &self.engine, &self.agent);
            let (at, count) = (next, records.len() as u32);
            let taken = take(slot, engine, io, CONVERSATION, at, records, sha256);
            match taken.await? {
                KeptMessagesTaken::More => next += count,
                KeptMessagesTaken::Merged { sha256 } => return Ok(Some(sha256)),
                KeptMessagesTaken::Unknown => panic!("the account is here"),
            }
        }
        Ok(None)
    }

    async fn ids(&self) -> Vec<String> {
        let records = records_of(&store(&self.agent, ME), PEER).await.unwrap();
        let messages = records.pages.into_iter().flat_map(|page| page.messages);
        messages.map(|m| m.id).collect()
    }
}

#[tokio::test]
async fn a_conversation_moves_whole_and_then_nothing_is_left_to_move() {
    let (browser, installed) = (Browser::default(), Installed::default());
    browser.hears(0..300).await;
    assert_eq!(browser.kept().await, [CONVERSATION]);
    let taken = installed.takes(&browser, 1).await.unwrap();
    assert!(taken.is_none(), "one answer held it all: nothing is tested");
    let sha256 = installed.takes(&browser, 99).await.unwrap().unwrap();
    assert_eq!(installed.ids().await.len(), 300);

    let step = KeptMessagesStep::Remove {
        conversation: CONVERSATION,
        sha256,
    };
    assert_eq!(browser.asked(step).await, KeptMessagesAnswer::Removed);
    assert!(browser.0 .0.lock().is_empty());
    assert!(browser.kept().await.is_empty());
    let kinds: Vec<_> = installed.agent.events();
    assert_eq!(kinds.len(), 1);
    assert_eq!(kinds[0].0, ConversationEventKind::Merged);
}

/// Stopped after each step in turn and begun again: nothing is lost, doubled or brought back.
#[tokio::test]
async fn a_move_cut_short_goes_on_from_there() {
    for stopped_after in 0..4 {
        let (browser, installed) = (Browser::default(), Installed::default());
        browser.hears(0..300).await;
        let done = installed.takes(&browser, stopped_after).await.unwrap();
        if done.is_some() {
            // Taken, and the browser's copy still there: deleted at the agent in between.
            let s = store(&installed.agent, ME);
            assert!(s.remove(PEER, "00042", 8000.0).await.unwrap());
        }
        assert_eq!(
            browser
                .store()
                .find(PEER, "00042")
                .await
                .unwrap()
                .map(|f| f.2),
            Some(42)
        );
        let again = installed.takes(&browser, 99).await.unwrap();
        assert!(again.is_some());
        let ids = installed.ids().await;
        assert_eq!(ids.len(), 300 - usize::from(done.is_some()));
        assert!(ids.is_sorted());
    }
}

#[tokio::test]
async fn what_changed_since_it_was_taken_stays_until_it_is_taken_again() {
    let (browser, installed) = (Browser::default(), Installed::default());
    browser.hears(0..10).await;
    let sha256 = installed.takes(&browser, 9).await.unwrap().unwrap();
    browser.hears(10..11).await;
    let step = KeptMessagesStep::Remove {
        conversation: CONVERSATION,
        sha256,
    };
    assert!(give(&browser, step).await.is_err());
    installed.takes(&browser, 9).await.unwrap().unwrap();
    assert_eq!(installed.ids().await.len(), 11);
}

#[tokio::test]
async fn records_out_of_order_or_not_as_they_were_read_are_refused() {
    let (browser, installed) = (Browser::default(), Installed::default());
    browser.hears(0..10).await;
    let step = KeptMessagesStep::Read {
        conversation: CONVERSATION,
        from: 0,
    };
    let KeptMessagesAnswer::Records { records, sha256 } = browser.asked(step).await else {
        panic!("not records");
    };
    let (slot, engine, io) = (&installed.slot, &installed.engine, &installed.agent);
    let send = |of, from, records, sha256| take(slot, engine, io, of, from, records, sha256);
    let digest = || sha256.clone();
    let to = CONVERSATION;

    assert!(send(to, 1, records.clone(), digest()).await.is_err());
    let (first, rest) = records.split_at(1);
    for from in [0, 2] {
        // Begun, then gone on with at a record that is not the next.
        let begun = send(to, 0, first.to_vec(), None).await;
        assert_eq!(begun, Ok(KeptMessagesTaken::More));
        if from > 0 {
            assert_eq!(send(to, from, rest.to_vec(), digest()).await, refused());
        }
    }
    // Of another conversation from the second record on.
    let other = KeptConversation {
        cid: ME,
        peer_cid: PEER + 1,
    };
    let begun = send(to, 0, first.to_vec(), None).await;
    assert_eq!(begun, Ok(KeptMessagesTaken::More));
    assert_eq!(send(other, 1, rest.to_vec(), digest()).await, refused());
    // Whole, and another's.
    let stranger = send(other, 0, records.clone(), digest()).await;
    assert!(stranger.unwrap_err().contains("another conversation"));

    // One letter of one message: it reads as a conversation, and not the one that was sent.
    let mut altered = records.clone();
    let page = &mut altered[2].value;
    let word = page.windows(4).position(|at| at == b"said").unwrap();
    page[word] = b'p';
    let altered = send(to, 0, altered, digest()).await;
    assert!(altered.unwrap_err().contains("not the ones that were sent"));
    assert!(installed.ids().await.is_empty());

    assert!(send(to, 0, records.clone(), digest()).await.is_ok());
    assert_eq!(installed.ids().await.len(), 10);
}

fn refused() -> Result<KeptMessagesTaken, String> {
    Err(super::take::OUT_OF_ORDER.into())
}

/// What the browser holds for an account that is not here any more goes nowhere.
#[tokio::test]
async fn only_the_accounts_that_are_here_are_listed() {
    let browser = Browser::default();
    browser.hears(0..1).await;
    let gone = Store {
        kv: &browser.0,
        own: ME + 100,
    };
    let left = gone.append(PEER, &heard("00001", 1.0), None, 1.0).await;
    assert!(left.unwrap().is_some());
    assert_eq!(browser.kept().await, [CONVERSATION]);
}

/// A store that does not do as it is asked: it says so, or only a read shows it.
struct Bad {
    has: MemoryKv,
    answer: KvResult<()>,
}

impl ConversationKv for Bad {
    fn get<'a>(&'a self, key: &'a str) -> BoxFuture<'a, KvResult<Option<Vec<u8>>>> {
        self.has.get(key)
    }
    fn set<'a>(&'a self, _: &'a str, _: Vec<u8>) -> BoxFuture<'a, KvResult<()>> {
        Box::pin(async { self.answer.clone() })
    }
    fn delete<'a>(&'a self, _: &'a str) -> BoxFuture<'a, KvResult<()>> {
        Box::pin(async { self.answer.clone() })
    }
    fn keys(&self) -> BoxFuture<'_, KvResult<Vec<String>>> {
        self.has.keys()
    }
    fn change(&self, _: Vec<Written>) -> BoxFuture<'_, KvResult<()>> {
        Box::pin(async { self.answer.clone() })
    }
}

#[tokio::test]
async fn an_agent_that_did_not_store_it_does_not_say_it_has_it() {
    let browser = Browser::default();
    browser.hears(0..10).await;
    for answer in [Err("the disk is full".to_string()), Ok(())] {
        let bad = Bad {
            has: MemoryKv::default(),
            answer,
        };
        let s = Store { kv: &bad, own: ME };
        let theirs = records_of(&browser.store(), PEER).await.unwrap();
        assert!(s.merge(PEER, theirs, 20.0).await.is_err());
    }
}
