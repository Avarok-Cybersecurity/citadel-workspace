//! Two agent-hosted ILMs wired to each other through a double of the agent. No SDK and no
//! sockets: each account's store is a map, and a frame one account's transport sends is fed to
//! the other's registry exactly as the agent's P2P read stream would feed it. What is real is
//! everything this module assembles: ILM, the shared backend, the shared wire encoding.

use super::*;
use citadel_internal_service_connector::messenger::backend::CitadelWorkspaceBackend;
use citadel_internal_service_types::SecurityLevel;
use citadel_user::device_cert::{DeviceId, FIRST_DEVICE};
use intersession_layer_messaging::{Backend, QueueKind};
use parking_lot::Mutex;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Weak};
use std::time::Duration;
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver, UnboundedSender};
use uuid::Uuid;

const ALICE: u64 = 1001;
const BOB: u64 = 2002;
const PATIENCE: Duration = Duration::from_secs(20);

struct FakeAgent {
    cid: u64,
    peer: u64,
    store: Arc<Mutex<HashMap<String, Vec<u8>>>>,
    writes: Mutex<Vec<String>>,
    peer_registry: Mutex<Weak<IlmRegistry>>,
    /// The device of the peer's account the link reaches.
    peer_device: Mutex<DeviceId>,
    accepts: AtomicBool,
    store_hangs: AtomicBool,
    delivered: UnboundedSender<MessageNotification>,
    acked: UnboundedSender<(u64, Vec<String>)>,
    /// The device of its account this agent is, and the account's mailbox.
    device: DeviceId,
    mailbox: Arc<mailbox::FakeMailbox>,
    own_copies: UnboundedSender<MessageNotification>,
    /// Every queued row reported unreadable: (queue, peer).
    set_aside: Mutex<Vec<(QueueKind, Option<u64>)>>,
    /// When set, deliveries go to a real conversation store, as the agent's do (ilm/io.rs).
    conversations: Mutex<Option<Arc<acks_cases::Conversations>>>,
    /// Whether the link to the peer is up; down, only mailboxes reach the peer.
    linked: AtomicBool,
    /// The peer account's mailbox, which this account's deposits for the peer land in.
    peer_mailbox: Mutex<Weak<mailbox::FakeMailbox>>,
    /// What the server was said to hold: (peer, chat message ids).
    held: Mutex<Vec<(u64, Vec<String>)>>,
    /// When set, the next peer-list read fails, as a server that did not answer.
    peer_list_fails: AtomicBool,
}

struct Account {
    io: Arc<FakeAgent>,
    registry: Arc<IlmRegistry>,
    delivered: UnboundedReceiver<MessageNotification>,
    acked: UnboundedReceiver<(u64, Vec<String>)>,
    own_copies: UnboundedReceiver<MessageNotification>,
}

/// Pacing a test can wait out (registry.rs `Pacing`).
const QUICK: registry::Pacing = registry::Pacing {
    roster_refresh: Duration::from_millis(200),
    own_sync: Duration::from_millis(50),
    start_limit: Duration::from_secs(2),
    replacement_wait: Duration::from_secs(2),
};

fn account(cid: u64, peer: u64) -> Account {
    device(cid, peer, FIRST_DEVICE, Arc::default())
}

/// Device `id` of account `cid`, sharing `mailbox` with the account's other devices.
fn device(cid: u64, peer: u64, id: DeviceId, mailbox: Arc<mailbox::FakeMailbox>) -> Account {
    let (delivered_tx, delivered) = unbounded_channel();
    let (acked_tx, acked) = unbounded_channel();
    let (own_tx, own_copies) = unbounded_channel();
    mailbox.enrol(id);
    let io = Arc::new(FakeAgent {
        cid,
        peer,
        store: Default::default(),
        writes: Mutex::default(),
        peer_registry: Mutex::new(Weak::new()),
        peer_device: Mutex::new(FIRST_DEVICE),
        accepts: AtomicBool::new(true),
        store_hangs: AtomicBool::new(false),
        delivered: delivered_tx,
        acked: acked_tx,
        device: id,
        mailbox,
        own_copies: own_tx,
        set_aside: Mutex::default(),
        conversations: Mutex::default(),
        linked: AtomicBool::new(true),
        peer_mailbox: Mutex::new(Weak::new()),
        held: Mutex::default(),
        peer_list_fails: AtomicBool::new(false),
    });
    Account {
        io,
        registry: Arc::new(IlmRegistry::new(QUICK)),
        delivered,
        acked,
        own_copies,
    }
}

fn pair() -> (Account, Account) {
    let alice = account(ALICE, BOB);
    let bob = account(BOB, ALICE);
    *alice.io.peer_registry.lock() = Arc::downgrade(&bob.registry);
    *bob.io.peer_registry.lock() = Arc::downgrade(&alice.registry);
    (alice, bob)
}

async fn host(account: &Account) -> Arc<registry::IlmHost> {
    account
        .registry
        .ensure(account.io.cid, account.io.clone())
        .await
        .expect("the ILM starts")
        .expect("no other start in progress")
}

#[path = "tests_waits.rs"]
mod waits;
use waits::{next, send};

#[path = "tests_mailbox.rs"]
mod mailbox;

#[path = "tests_store.rs"]
mod store;

#[path = "tests_own.rs"]
mod own_cases;

#[path = "tests_cases.rs"]
mod cases;

#[path = "tests_acks.rs"]
mod acks_cases;

#[path = "tests_numbering.rs"]
mod numbering_cases;

#[path = "tests_replaced.rs"]
mod replaced_cases;

#[path = "tests_set_aside.rs"]
mod set_aside_cases;

#[path = "tests_standstill.rs"]
mod standstill;

#[path = "tests_shed.rs"]
mod shed_cases;

#[path = "tests_fake_io.rs"]
mod fake_io;

#[path = "tests_held.rs"]
mod held_cases;
