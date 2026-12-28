//! What a connection is lent beside an account that is left out of the copy, over real account
//! stores (roots_support.rs). `BOB` is left out, for each reason there is.

use super::*;
use crate::kernel::handover::manifest::RecordDigest;
use crate::kernel::handover::ports::{RecordPort, Stored};
use crate::kernel::handover::roots_support::{agent, agent_over, Agent, TTL};
use crate::kernel::handover::side::Given;
use crate::kernel::p2p_kex::book::PinBook;
use crate::kernel::p2p_kex::standing::{IdentityStanding, Standing, StandingBook};
use crate::kernel::revfs_seed::{Entry, SeedRecords};
use citadel_internal_service_types::LeaseHolder::{InPageAgent, InstalledAgent};
use citadel_sdk::prelude::{BackendType, PinUpdate};
use std::path::Path;
use std::sync::Arc;

const ALICE: u64 = 7;
const BOB: u64 = 8;

/// The records that are of every account, as an agent that has both keeps them.
struct Shared(Stored);

impl Shared {
    fn of_both() -> Arc<Self> {
        let (mut pins, mut standings) = (PinBook::default(), StandingBook::default());
        for cid in [ALICE, BOB] {
            let pin = PinUpdate {
                identity_key: vec![cid as u8],
                replaces: None,
                revocations: None,
            };
            assert!(pins.save(cid, 20, &pin));
            let standing = IdentityStanding::first_device([cid as u8; 16]);
            standings.set(cid, Standing::Identity(standing));
        }
        Arc::new(Self(Stored::from([
            (AccountRecordKey::Identity, b"person".to_vec()),
            (AccountRecordKey::PageValues, b"values".to_vec()),
            (AccountRecordKey::PeerPins, pins.encode()),
            (
                AccountRecordKey::DeviceStandings,
                standings.encode().unwrap(),
            ),
        ])))
    }
}

#[async_trait::async_trait]
impl RecordPort for Shared {
    fn owns(&self, key: AccountRecordKey) -> bool {
        self.0.contains_key(&key)
    }
    async fn stored(&self) -> Result<Stored, Refusal> {
        Ok(self.0.clone())
    }
    async fn write(
        &self,
        _key: AccountRecordKey,
        _bytes: Option<Vec<u8>>,
    ) -> Result<RecordDigest, Refusal> {
        unreachable!("it only lends")
    }
}

/// `BOB` as a store has him whose read failed (unreadable.rs).
struct DoesNotRead;

#[async_trait::async_trait]
impl RecordPort for DoesNotRead {
    fn owns(&self, key: AccountRecordKey) -> bool {
        key == AccountRecordKey::Account { cid: BOB }
    }
    async fn stored(&self) -> Result<Stored, Refusal> {
        Ok(Stored::new())
    }
    async fn write(
        &self,
        _key: AccountRecordKey,
        _bytes: Option<Vec<u8>>,
    ) -> Result<RecordDigest, Refusal> {
        unreachable!("nothing of him is taken")
    }
    fn absent_but_not_removed(&self, _key: AccountRecordKey) -> bool {
        true
    }
    fn unreadable(&self) -> BTreeSet<u64> {
        BTreeSet::from([BOB])
    }
}

#[derive(Debug, Clone, Copy)]
enum LeftOut {
    /// It is loaded, and its record cannot be read now.
    Damaged,
    /// Its files were bad when the agent started.
    NotLoaded,
    /// Its recovery roots are sealed under a key this agent does not have.
    RootsDoNotOpen,
}
const REASONS: [LeftOut; 3] = [
    LeftOut::Damaged,
    LeftOut::NotLoaded,
    LeftOut::RootsDoNotOpen,
];

fn damage(dir: &Path, cid: u64) -> usize {
    let entries = std::fs::read_dir(dir).unwrap();
    entries
        .map(|entry| {
            let path = entry.unwrap().path();
            let stem = path.file_stem().and_then(|stem| stem.to_str());
            if path.is_dir() {
                damage(&path, cid)
            } else if stem == Some(&cid.to_string()) {
                std::fs::write(&path, vec![0xAA; 4096]).unwrap();
                1
            } else {
                0
            }
        })
        .sum()
}

/// An agent with the accounts `others` and `BOB`, who is left out because of `why`.
async fn beside(others: &[u64], why: LeftOut, dir: &Path) -> Agent {
    let store = BackendType::Filesystem(dir.to_string_lossy().into_owned());
    let mut agent = agent_over(InstalledAgent, store.clone()).await;
    let bob = [BOB];
    let held = match why {
        LeftOut::Damaged => &bob[..0],
        _ => &bob[..],
    };
    for cid in others.iter().chain(held) {
        agent.has(*cid, &[*cid as u8]).await;
    }
    match why {
        LeftOut::Damaged => agent.side.ports.push(Arc::new(DoesNotRead)),
        LeftOut::NotLoaded => {
            let ring = agent.vault().keys().await.unwrap().encode();
            drop(agent);
            assert!(damage(dir, BOB) > 0);
            agent = agent_over(InstalledAgent, store).await;
            agent.vault().adopt(&ring).await.unwrap();
        }
        LeftOut::RootsDoNotOpen => {
            let roots = SeedRecords::store(&agent.accounts, BOB, Entry::Roots, vec![1, 2, 3]);
            roots.await.unwrap();
        }
    }
    agent.side.ports.push(Shared::of_both());
    agent.takes_the_lease(1).await;
    agent
}

async fn lent(agent: &Agent, shown: &[u64]) -> Given {
    let reach = Reach::Shown(shown.iter().copied().collect());
    agent.side.give(Some(TTL), 2, &reach).await.unwrap()
}

fn bytes(given: &Given, key: AccountRecordKey) -> Option<&[u8]> {
    let mut records = given.records.records.iter();
    records.find(|record| record.key == key)?.bytes.as_deref()
}

/// Whose entries are in the pins, the standings and the file keys that were lent.
fn named(given: &Given) -> [BTreeSet<u64>; 3] {
    let pins = bytes(given, AccountRecordKey::PeerPins);
    let standings = bytes(given, AccountRecordKey::DeviceStandings);
    let keys = bytes(given, AccountRecordKey::FileKeys).map(|keys| FileKeys::decode(keys).unwrap());
    let holds = |cid: &u64| keys.as_ref().is_some_and(|keys| !keys.of(*cid).is_empty());
    [
        pins.map_or(BTreeSet::new(), |book| {
            PinBook::decode(book).unwrap().accounts()
        }),
        standings.map_or(BTreeSet::new(), |book| {
            StandingBook::decode(book).unwrap().accounts()
        }),
        [ALICE, BOB].into_iter().filter(holds).collect(),
    ]
}

fn nothing_of_all(given: &Given, case: &str) {
    for key in [AccountRecordKey::Identity, AccountRecordKey::PageValues] {
        assert_eq!(bytes(given, key), None, "{case}: {key:?}");
    }
}

#[tokio::test]
async fn beside_an_account_left_out_only_what_is_of_the_shown_one_is_lent() {
    for why in REASONS {
        let dir = tempfile::tempdir().unwrap();
        let agent = beside(&[ALICE], why, dir.path()).await;
        let given = lent(&agent, &[ALICE]).await;
        let case = format!("{why:?}");
        assert_eq!(given.left_out, [BOB], "{case}");
        assert!(given.not_proved.is_empty(), "{case}");
        nothing_of_all(&given, &case);
        for of in named(&given) {
            assert_eq!(of, BTreeSet::from([ALICE]), "{case}");
        }
        let alice = AccountRecordKey::Account { cid: ALICE };
        assert!(bytes(&given, alice).is_some(), "{case}");
    }
}

/// The browser keeps its copy of an account that does not load at the agent's next start.
#[tokio::test]
async fn an_account_that_does_not_load_is_not_said_to_be_removed() {
    let dir = tempfile::tempdir().unwrap();
    let store = BackendType::Filesystem(dir.path().to_string_lossy().into_owned());
    let first = agent_over(InstalledAgent, store.clone()).await;
    let browser = agent(InPageAgent).await;
    first.has(BOB, &[8]).await;
    first.takes_the_lease(1).await;
    let (copy, _) = first.lend(2).await.unwrap();
    let _taken = browser.follows(copy, 3).await.unwrap();
    let manifest = first.side.manifest.clone();
    drop(first);
    assert!(damage(dir.path(), BOB) > 0);

    let mut again = agent_over(InstalledAgent, store).await;
    again.side.manifest = manifest;
    again.side.restarted(4).await.unwrap();
    again.takes_the_lease(5).await;
    let (copy, left_out) = again.lend(6).await.unwrap();
    assert_eq!(left_out, [BOB]);
    let _taken = browser.follows(copy, 7).await.unwrap();
    assert!(browser.accounts.cid_is_registered(BOB).await.unwrap());
    assert!(browser.opens_files_of(BOB, 8).await);
}

/// The same where its record does not read while the agent takes another copy.
#[tokio::test]
async fn an_account_that_does_not_read_during_an_import_is_not_said_to_be_removed() {
    let (reads, browser) = (agent(InstalledAgent).await, agent(InPageAgent).await);
    reads.has(BOB, &[8]).await;
    reads.takes_the_lease(1).await;
    let (copy, _) = reads.lend(2).await.unwrap();
    let _taken = browser.follows(copy, 3).await.unwrap();

    let mut installed = agent(InstalledAgent).await;
    installed.side.manifest = reads.side.manifest.clone();
    installed.side.ports.insert(0, Arc::new(DoesNotRead));
    installed.takes_the_lease(4).await;
    let (copy, left_out) = installed.lend(5).await.unwrap();
    assert_eq!(left_out, [BOB]);
    let _taken = browser.follows(copy, 6).await.unwrap();
    assert!(browser.accounts.cid_is_registered(BOB).await.unwrap());
}

#[tokio::test]
async fn where_no_account_reads_nothing_is_lent_to_a_connection_that_shows_none() {
    for why in REASONS {
        let dir = tempfile::tempdir().unwrap();
        let agent = beside(&[], why, dir.path()).await;
        let given = lent(&agent, &[]).await;
        let case = format!("{why:?}");
        assert_eq!(given.left_out, [BOB], "{case}");
        nothing_of_all(&given, &case);
        assert_eq!(named(&given), [const { BTreeSet::new() }; 3], "{case}");
        let books = [
            AccountRecordKey::PeerPins,
            AccountRecordKey::DeviceStandings,
            AccountRecordKey::FileKeys,
        ];
        let mut others = given.records.records.iter();
        assert!(others.all(|one| one.bytes.is_none() || books.contains(&one.key)));
    }
}

#[tokio::test]
async fn with_every_account_here_shown_what_is_of_all_of_them_is_lent() {
    let mut agent = agent(InstalledAgent).await;
    for cid in [ALICE, BOB] {
        agent.has(cid, &[cid as u8]).await;
    }
    agent.side.ports.push(Shared::of_both());
    agent.takes_the_lease(1).await;
    let given = lent(&agent, &[ALICE, BOB]).await;
    assert_eq!(
        bytes(&given, AccountRecordKey::Identity),
        Some(&b"person"[..])
    );
    assert_eq!(
        bytes(&given, AccountRecordKey::PageValues),
        Some(&b"values"[..])
    );
    let both = BTreeSet::from([ALICE, BOB]);
    assert_eq!(named(&given)[..2], [both.clone(), both]);
}

/// The books are of the shown accounts also where no other account is known to be here.
#[test]
fn an_entry_of_an_account_that_is_not_here_is_lent_to_nobody_who_has_not_shown_it() {
    let books = Shared::of_both().0.clone();
    let records = books.into_iter().map(|(key, bytes)| AccountRecord {
        key,
        generation: citadel_internal_service_types::RecordGeneration { lease: 1, seq: 1 },
        bytes: Some(bytes),
    });
    let alice = BTreeSet::from([ALICE]);
    let (records, kept_back) =
        narrowed(records.collect(), &alice, &Reach::Shown(alice.clone())).unwrap();
    assert!(kept_back.is_empty());
    let given = Given {
        records: citadel_internal_service_types::AccountRecords {
            lease: None,
            records,
            removed: None,
            settled: None,
            another: None,
        },
        left_out: Vec::new(),
        not_proved: Vec::new(),
    };
    assert_eq!(named(&given)[..2], [alice.clone(), alice]);
}
