//! A server under test: the real `Service` over the in-memory store, with the
//! two I/O ports it needs recorded rather than mocked: which devices have a
//! live session (and what was forwarded to them), and what the notifier was
//! told.
#![allow(dead_code)]

use citadel_multipath::memory::{MemClock, MemMailbox};
use citadel_multipath::path::{DeviceKey, SignedRevocations};
use citadel_multipath::server::{
    Conversation, DepositNotifier, KeyVerifier, ListingChanged, MailboxLimits, MailboxStore, Op,
    Quota, Router, ServerFrame, Service,
};
use citadel_multipath::wire::{Header, Kind, SealedEnvelope};
use citadel_multipath::{Cid, Cursor, DeviceId, Instant, MessageId, Seq, Ttl};
use futures::executor::block_on;
use std::cell::RefCell;
use std::collections::{BTreeMap, BTreeSet};
use std::rc::Rc;

pub const MAX_TTL_MS: u64 = 1_000;
/// What every server is configured with: a published ML-KEM-768 mailbox key is at most 9851
/// bytes, and 16 KiB leaves room for certificates that vouch for more keys.
pub const MAX_KEY_BYTES: u64 = 16_384;

/// Test values: small enough that each cap is reached in a few deposits.
pub fn limits(quota: Quota) -> MailboxLimits {
    MailboxLimits {
        max_ttl_ms: MAX_TTL_MS,
        max_key_bytes: MAX_KEY_BYTES,
        max_take: 4,
        quota,
    }
}

pub const ROOMY: Quota = Quota {
    device_items: 1_000,
    device_bytes: 1 << 20,
    total_items: 10_000,
    total_bytes: 1 << 24,
};

#[derive(Clone, Default)]
pub struct Sessions {
    pub online: Rc<RefCell<BTreeSet<DeviceId>>>,
    pub forwarded: Rc<RefCell<BTreeMap<DeviceId, Vec<ServerFrame>>>>,
    /// Who fetched whose listing, kept until that session ends (`Server::online`).
    pub watching: Rc<RefCell<BTreeMap<Cid, BTreeSet<DeviceId>>>>,
    pub noticed: Rc<RefCell<BTreeMap<DeviceId, Vec<ListingChanged>>>>,
}

impl Router for Sessions {
    fn online(&self, device: DeviceId) -> bool {
        self.online.borrow().contains(&device)
    }

    fn forward(&self, device: DeviceId, frame: Vec<u8>) -> bool {
        if !self.online(device) {
            return false;
        }
        if let Some(notice) = ListingChanged::decode(&frame) {
            let notice = notice.expect("a listing notice");
            self.noticed
                .borrow_mut()
                .entry(device)
                .or_default()
                .push(notice);
            return true;
        }
        let frame = ServerFrame::decode(&frame).expect("a server frame");
        self.forwarded
            .borrow_mut()
            .entry(device)
            .or_default()
            .push(frame);
        true
    }

    fn watch(&self, session: DeviceId, cid: Cid) {
        self.watching
            .borrow_mut()
            .entry(cid)
            .or_default()
            .insert(session);
    }

    fn watchers(&self, cid: Cid) -> Vec<DeviceId> {
        let watching = self.watching.borrow();
        watching.get(&cid).into_iter().flatten().copied().collect()
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Told {
    Deposited(DeviceId, Cursor, Instant, Conversation),
    Acked(DeviceId, Cursor),
}

#[derive(Clone, Default)]
pub struct Notifier(pub Rc<RefCell<Vec<Told>>>);

impl DepositNotifier for Notifier {
    async fn deposited(&self, to: DeviceId, up_to: Cursor, at: Instant, c: Conversation) {
        self.0.borrow_mut().push(Told::Deposited(to, up_to, at, c));
    }

    async fn acked(&self, device: DeviceId, up_to: Cursor) {
        self.0.borrow_mut().push(Told::Acked(device, up_to));
    }
}

/// A device's key here begins with its CID's low byte: the stand-in for "signed by a key its account
/// certified" (the SDK's `PublishedMailboxKey::verify`, run by a real server). It keeps the
/// rule's shape: one device's key is never another's.
#[derive(Clone, Copy, Default)]
pub struct OwnKeyOnly;

pub fn served_list(cid: Cid) -> SignedRevocations {
    SignedRevocations(cid.0.to_be_bytes().to_vec())
}

pub fn own_key(device: DeviceId) -> DeviceKey {
    DeviceKey(vec![device.cid.0 as u8])
}

impl KeyVerifier for OwnKeyOnly {
    async fn verify(&self, device: DeviceId, key: &DeviceKey) -> Result<(), String> {
        if key.0.first() == own_key(device).0.first() {
            Ok(())
        } else {
            Err("not this device's key".into())
        }
    }
    /// Every account's list is its cid's bytes: enough to see that the list travels with the
    /// directory, and whose it is.
    async fn revocations(&self, cid: Cid) -> Option<SignedRevocations> {
        Some(served_list(cid))
    }
}

pub type TestService = Service<MemMailbox, Sessions, Notifier, MemClock, OwnKeyOnly>;

pub struct Server {
    pub service: TestService,
    next_id: u64,
}

pub fn dev(cid: u64) -> DeviceId {
    DeviceId {
        cid: Cid(cid),
        device: [0; 16],
    }
}

impl Server {
    pub fn new(quota: Quota) -> Self {
        let service = Service {
            store: MemMailbox::new(quota),
            router: Sessions::default(),
            notifier: Notifier::default(),
            clock: MemClock::default(),
            verifier: OwnKeyOnly,
            limits: limits(quota),
        };
        let server = Self {
            service,
            next_id: 0,
        };
        for cid in [1, 2, 3] {
            block_on(server.service.store.publish(dev(cid), own_key(dev(cid)))).expect("publish");
        }
        server
    }

    pub fn online(&self, device: DeviceId, up: bool) {
        let mut online = self.service.router.online.borrow_mut();
        if up {
            online.insert(device);
        } else {
            online.remove(&device);
            let mut watching = self.service.router.watching.borrow_mut();
            for watchers in watching.values_mut() {
                watchers.remove(&device);
            }
        }
    }

    /// Send `op` from `session`'s device and return the server's answer.
    pub fn call(&mut self, session: DeviceId, op: Op) -> ServerFrame {
        self.next_id += 1;
        let frame = ServerFrame::Request {
            id: self.next_id,
            op,
        }
        .encode();
        let reply = block_on(self.service.handle(session, &frame)).expect("a reply");
        let reply = ServerFrame::decode(&reply).expect("decodes");
        match &reply {
            ServerFrame::Reply { id, .. } => assert_eq!(*id, self.next_id, "paired"),
            other => panic!("not a reply: {other:?}"),
        }
        reply
    }

    pub fn told(&self) -> Vec<Told> {
        self.service.notifier.0.borrow().clone()
    }
}

pub fn env(from: DeviceId, to: DeviceId, n: u8, ttl: Option<Ttl>, len: usize) -> SealedEnvelope {
    SealedEnvelope {
        header: Header {
            id: MessageId([n; 16]),
            from_device: from,
            to_device: to,
            seq: Seq(n as u64),
            kind: Kind::Data,
            ttl,
        },
        ct: vec![n; len],
    }
}
