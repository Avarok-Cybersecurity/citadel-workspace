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
}

impl HostIo for FakeAgent {
    fn local_db(
        &self,
        request: InternalServiceRequest,
    ) -> BoxFuture<'static, InternalServiceResponse> {
        if self.store_hangs.load(Ordering::SeqCst) {
            return Box::pin(std::future::pending());
        }
        let answer = self.answer(request);
        Box::pin(async move { answer })
    }

    fn send_frame(
        &self,
        request: InternalServiceRequest,
    ) -> BoxFuture<'static, Result<(), String>> {
        let InternalServiceRequest::Message {
            message,
            cid,
            peer_cid,
            ..
        } = request
        else {
            panic!("an ILM frame is always a Message")
        };
        assert_eq!(cid, self.cid, "a frame left under the wrong account");
        assert_eq!(peer_cid, Some(self.peer), "a frame left for the wrong peer");
        // What the peer's agent read stream produces from these bytes.
        let arrived = MessageNotification {
            message,
            cid: self.peer,
            peer_cid: self.cid,
            request_id: None,
        };
        let peer = self.peer_registry.lock().upgrade();
        Box::pin(async move {
            if let Some(registry) = peer {
                // A frame for an unhosted account is the raw path's; none here.
                assert!(
                    registry.feed(arrived).is_ok(),
                    "the peer did not take an ILM frame"
                );
            }
            Ok(())
        })
    }

    fn connected_peers(&self, _cid: u64) -> Vec<(u64, DeviceId)> {
        vec![(self.peer, *self.peer_device.lock())]
    }

    fn deliver(&self, cid: u64, notification: MessageNotification) -> BoxFuture<'static, bool> {
        assert_eq!(cid, self.cid);
        if let Some(store) = self.conversations.lock().clone() {
            return Box::pin(async move { store.0.delivered(&store.1, notification).await });
        }
        let taken =
            self.accepts.load(Ordering::SeqCst) && self.delivered.send(notification).is_ok();
        Box::pin(async move { taken })
    }

    fn acknowledged(
        &self,
        cid: u64,
        peer_cid: u64,
        message_ids: Vec<String>,
    ) -> BoxFuture<'static, Result<(), String>> {
        assert_eq!(cid, self.cid);
        let taken = self.acked.send((peer_cid, message_ids)).is_ok();
        Box::pin(async move { taken.then_some(()).ok_or_else(|| "nobody listening".into()) })
    }

    /// What the account's server lists (tests_mailbox.rs `listing`).
    fn admitted_devices(
        &self,
        cid: u64,
        of: u64,
    ) -> BoxFuture<'static, Result<Vec<DeviceId>, String>> {
        let listed = self.mailbox.listing(cid, of, self.device);
        Box::pin(async move { listed.ok_or_else(|| "no listing".to_string()) })
    }

    fn own_device(&self, _: u64) -> DeviceId {
        self.device
    }

    fn mailbox_deposit(
        &self,
        cid: u64,
        to: u64,
        body: Vec<u8>,
        ttl_ms: Option<u64>,
    ) -> BoxFuture<'static, Result<(), String>> {
        self.mailbox.deposit_for(cid, to, self.device, body, ttl_ms);
        Box::pin(async { Ok(()) })
    }

    fn mailbox_take(&self, _: u64) -> BoxFuture<'static, Result<Vec<MailboxCopy>, String>> {
        let taken = self.mailbox.take(self.device);
        Box::pin(async move { Ok(taken) })
    }

    fn mailbox_commit(
        &self,
        _: u64,
        through: Vec<(u64, DeviceId, u64)>,
    ) -> BoxFuture<'static, Result<(), String>> {
        self.mailbox.commit(self.device, &through);
        Box::pin(async { Ok(()) })
    }

    fn deliver_own_copy(
        &self,
        cid: u64,
        notification: MessageNotification,
    ) -> BoxFuture<'static, bool> {
        assert_eq!(cid, self.cid);
        let taken = self.own_copies.send(notification).is_ok();
        Box::pin(async move { taken })
    }

    fn revoked_devices(&self, _: u64, _: u64) -> Vec<DeviceId> {
        Vec::new()
    }

    fn set_aside(&self, cid: u64, queue: QueueKind, peer_cid: Option<u64>) {
        assert_eq!(cid, self.cid);
        self.set_aside.lock().push((queue, peer_cid));
    }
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
