//! A record of an account this device does not have, over real account stores (roots_support.rs).

use super::super::ports::RecordPort;
use super::super::reach::Reach;
use super::super::roots_support::{agent, Agent, TTL};
use super::super::side::HandoverSide;
use super::super::Refusal;
use citadel_internal_service_types::LeaseHolder::{InPageAgent, InstalledAgent};
use citadel_internal_service_types::{AccountRecordKey, AccountRecords, LeaseIntent};
use std::collections::BTreeSet;
use std::sync::Arc;

const ALICE: u64 = 7;
const KEY: AccountRecordKey = AccountRecordKey::Account { cid: ALICE };
const TAKE: LeaseIntent = LeaseIntent::TakeLease { ttl_ms: TTL };

async fn records(root: u8) -> AccountRecords {
    let browser = agent(InPageAgent).await;
    browser.has(ALICE, &[root]).await;
    let given = browser.side.give(None, 1, &Reach::Every).await;
    given.unwrap().records
}

fn nobody() -> Reach {
    Reach::Shown(BTreeSet::new())
}

/// A port with no record of its own, that says something of the accounts here.
#[derive(Default)]
struct Says {
    signed_in: BTreeSet<u64>,
    unread: Option<&'static str>,
}

#[async_trait::async_trait]
impl RecordPort for Says {
    fn owns(&self, _key: AccountRecordKey) -> bool {
        false
    }
    async fn stored(&self) -> Result<super::super::ports::Stored, Refusal> {
        match self.unread {
            Some(why) => Err(super::super::ports::store_error(why)),
            None => Ok(Default::default()),
        }
    }
    async fn write(
        &self,
        _key: AccountRecordKey,
        _bytes: Option<Vec<u8>>,
    ) -> Result<super::RecordDigest, Refusal> {
        unreachable!("it owns none")
    }
    fn signed_in(&self) -> BTreeSet<u64> {
        self.signed_in.clone()
    }
}

fn beside(agent: &Agent, says: Says) -> HandoverSide {
    let mut ports = agent.side.ports.clone();
    ports.push(Arc::new(says));
    HandoverSide {
        me: InstalledAgent,
        ports,
        manifest: agent.side.manifest.clone(),
    }
}

async fn here(agent: &Agent) -> bool {
    agent.accounts.cid_is_registered(ALICE).await.unwrap()
}

#[tokio::test]
async fn while_the_store_does_not_read_no_account_counts_as_absent() {
    let installed = agent(InstalledAgent).await;
    let unread = Says {
        unread: Some("the disk is gone"),
        ..Says::default()
    };
    let side = beside(&installed, unread);
    let taken = side.take_in(records(1).await, TAKE, 2, &nobody()).await;
    assert!(taken.is_err());
    assert!(!here(&installed).await);
    let nobody = nobody();
    let taken = installed.side.take_in(records(1).await, TAKE, 3, &nobody);
    assert!(taken.await.is_ok(), "once it reads");
    assert!(here(&installed).await);
}

#[tokio::test]
async fn an_account_signed_in_here_is_held_though_its_record_is_gone() {
    let installed = agent(InstalledAgent).await;
    let running = Says {
        signed_in: BTreeSet::from([ALICE]),
        ..Says::default()
    };
    let side = beside(&installed, running);
    let taken = side.take_in(records(1).await, TAKE, 2, &nobody()).await;
    let taken = taken.unwrap();
    assert!(!taken.written.contains(&KEY), "{:?}", taken.written);
    assert_eq!(taken.kept_own, [ALICE]);
    assert!(!here(&installed).await);
}

#[tokio::test]
async fn an_account_that_came_after_the_look_is_not_replaced() {
    let installed = agent(InstalledAgent).await;
    let port = installed.side.port(KEY).unwrap();
    let theirs = records(9).await;
    let theirs = theirs.records.iter().find(|one| one.key == KEY).unwrap();
    installed.has(ALICE, &[1]).await;
    let written = port.write_new(KEY, theirs.bytes.clone().unwrap()).await;
    assert!(written.is_err());
    assert_eq!(installed.opens(ALICE).await, [1]);
}

#[tokio::test]
async fn a_new_account_is_filed_under_its_number_and_names_a_host() {
    let installed = agent(InstalledAgent).await;
    let port = installed.side.port(KEY).unwrap();
    let theirs = records(9).await;
    let theirs = theirs.records.iter().find(|one| one.key == KEY).unwrap();
    let bytes = theirs.bytes.clone().unwrap();
    let another = AccountRecordKey::Account { cid: ALICE + 1 };
    assert!(port.write_new(another, bytes.clone()).await.is_err());

    let browser = agent(InPageAgent).await;
    browser.has(ALICE, &[9]).await;
    let put = browser.accounts.store_byte_map_value(
        ALICE,
        0,
        "_AGENT_SERVER_HOST",
        "host",
        b"https://acme.example/".to_vec(),
    );
    let _before = put.await.unwrap();
    let odd = browser.accounts.stored_account_record(ALICE).await;
    assert!(port.write_new(KEY, odd.unwrap().unwrap()).await.is_err());
    assert!(!here(&installed).await);
    assert!(port.write_new(KEY, bytes).await.is_ok());
    assert!(here(&installed).await);
}
