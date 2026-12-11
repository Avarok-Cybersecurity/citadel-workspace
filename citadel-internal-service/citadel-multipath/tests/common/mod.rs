//! A small world of devices on the in-memory server and links, driven by hand.
#![allow(dead_code)]

pub mod crypto;

use citadel_multipath::inbox::Received;
use citadel_multipath::memory::{
    pair, LinkControl, MemAccountState, MemClock, MemEnv, MemLink, MemOutboxStore, MemServer,
    MemServerPath,
};
use citadel_multipath::messenger::{Inbound, Limits, Messenger};
use citadel_multipath::outbox::RetryPolicy;
use citadel_multipath::server::{MailboxLimits, Quota};
use citadel_multipath::{Cid, DeviceId, LinkHealth, MessageId, PathId};
use crypto::{key_of, TestCrypto};
use futures::executor::block_on;
use std::collections::BTreeMap;

pub type Node =
    Messenger<MemServerPath, MemLink, MemAccountState, TestCrypto, MemEnv, MemOutboxStore>;

/// Test values, not product values: a retry a few ticks apart keeps the
/// property test's runs short, and the caps are far above what any test sends.
pub const LIMITS: Limits = Limits {
    retry: RetryPolicy {
        first_ms: 50,
        max_ms: 400,
    },
    outbox_cap: 10_000,
    max_recipients: 1024,
    outbox_bytes_cap: 1 << 30,
    inbox_cap: 10_000,
    take_batch: 16,
    commit_attempts: 8,
};
pub const MAX_TTL_MS: u64 = 24 * 60 * 60 * 1000;
/// Test values: far above what any test here deposits, so only the quota
/// tests ever meet a cap.
pub const MAILBOX: MailboxLimits = MailboxLimits {
    max_ttl_ms: MAX_TTL_MS,
    max_key_bytes: 8192,
    max_take: 1024,
    quota: Quota {
        device_items: 100_000,
        device_bytes: 1 << 30,
        total_items: 1_000_000,
        total_bytes: 1 << 32,
    },
};

/// Device `n` of account `cid`; device 0 is the account's first device (all zeros).
pub fn dev(cid: u64, n: u8) -> DeviceId {
    DeviceId {
        cid: Cid(cid),
        device: [n; 16],
    }
}

pub struct World {
    pub clock: MemClock,
    pub server: MemServer,
    pub nodes: BTreeMap<DeviceId, Node>,
    pub stores: BTreeMap<DeviceId, MemOutboxStore>,
    pub accounts: BTreeMap<Cid, MemAccountState>,
    pub links: BTreeMap<(DeviceId, DeviceId), LinkControl>,
    /// Everything handed up and committed, per receiving device, in order.
    pub inbox: BTreeMap<DeviceId, Vec<Received>>,
    /// Acknowledged sends, per sending device.
    pub delivered: BTreeMap<DeviceId, Vec<(DeviceId, MessageId)>>,
    /// When true, received messages are committed as soon as they arrive.
    pub auto_commit: bool,
    /// Bumped per (re)start, so a restarted device never reuses a message id.
    incarnation: u32,
    /// What each device added from now on opens with (`LIMITS` unless a test narrows it).
    pub limits: Limits,
}

impl World {
    pub fn new() -> Self {
        let clock = MemClock::default();
        let server = MemServer::new(MAILBOX, clock.clone());
        Self {
            clock,
            server,
            nodes: BTreeMap::new(),
            stores: BTreeMap::new(),
            accounts: BTreeMap::new(),
            links: BTreeMap::new(),
            inbox: BTreeMap::new(),
            delivered: BTreeMap::new(),
            auto_commit: true,
            incarnation: 0,
            limits: LIMITS,
        }
    }

    pub fn add(&mut self, device: DeviceId) {
        let store = self.stores.entry(device).or_default().clone();
        let account = self.accounts.entry(device.cid).or_default().clone();
        let path = self.server.register(device, key_of(device));
        self.incarnation += 1;
        let env = MemEnv::new(self.clock.clone(), self.incarnation);
        let node = block_on(Messenger::open(
            self.limits,
            path,
            account,
            TestCrypto(device),
            env,
            store,
        ))
        .expect("open");
        self.nodes.insert(device, node);
    }

    /// Restart a device from its durable stores only: in-memory state is lost.
    pub fn restart(&mut self, device: DeviceId) {
        self.nodes.remove(&device);
        let peers: Vec<_> = self
            .links
            .keys()
            .filter(|(a, b)| *a == device || *b == device)
            .copied()
            .collect();
        self.add(device);
        for (a, b) in peers {
            self.links.remove(&(a, b));
            self.connect(a, b);
        }
    }

    pub fn connect(&mut self, a: DeviceId, b: DeviceId) -> LinkControl {
        let (at_a, at_b, control) = pair(a, b);
        self.nodes.get_mut(&a).expect("a").add_peer(at_a);
        self.nodes.get_mut(&b).expect("b").add_peer(at_b);
        self.links.insert((a, b), control.clone());
        control
    }

    pub fn link(&self, a: DeviceId, b: DeviceId) -> &LinkControl {
        self.links
            .get(&(a, b))
            .or_else(|| self.links.get(&(b, a)))
            .expect("link")
    }

    pub fn set_server(&self, device: DeviceId, health: LinkHealth) {
        self.server.set_link(device, health);
    }

    fn absorb(&mut self, device: DeviceId, inbound: Inbound) {
        self.delivered
            .entry(device)
            .or_default()
            .extend(inbound.delivered);
        if inbound.received.is_empty() {
            return;
        }
        if self.auto_commit {
            let node = self.nodes.get_mut(&device).expect("node");
            block_on(node.commit(&inbound.received)).expect("commit");
        }
        self.inbox
            .entry(device)
            .or_default()
            .extend(inbound.received);
    }

    /// Deliver every frame already in flight, until nothing moves.
    pub fn pump(&mut self) -> usize {
        let mut moved = 0;
        loop {
            let mut any = false;
            for device in self.nodes.keys().copied().collect::<Vec<_>>() {
                let peers: Vec<DeviceId> = self
                    .links
                    .keys()
                    .filter_map(|(a, b)| {
                        if *a == device {
                            Some(*b)
                        } else if *b == device {
                            Some(*a)
                        } else {
                            None
                        }
                    })
                    .collect();
                let mut frames = Vec::new();
                let node = self.nodes.get_mut(&device).expect("node");
                while let Some(f) = node.server_mut().try_recv() {
                    frames.push((PathId::Server, f));
                }
                for peer in peers {
                    if let Some(link) = node.peer_mut(peer) {
                        while let Some(f) = link.try_recv() {
                            frames.push((PathId::Peer(peer), f));
                        }
                    }
                }
                for (from, frame) in frames {
                    any = true;
                    moved += 1;
                    let inbound = block_on(
                        self.nodes
                            .get_mut(&device)
                            .expect("node")
                            .on_frame(from, frame),
                    )
                    .expect("on_frame");
                    self.absorb(device, inbound);
                }
            }
            if !any {
                return moved;
            }
        }
    }

    pub fn fetch(&mut self, device: DeviceId) {
        let inbound =
            block_on(self.nodes.get_mut(&device).expect("node").fetch_mailbox()).expect("fetch");
        self.absorb(device, inbound);
    }

    pub fn tick_all(&mut self) -> Vec<citadel_multipath::messenger::Event> {
        let mut events = Vec::new();
        for node in self.nodes.values_mut() {
            events.extend(block_on(node.tick()));
        }
        events
    }

    pub fn bodies(&self, device: DeviceId) -> Vec<Vec<u8>> {
        self.inbox
            .get(&device)
            .map(|v| v.iter().map(|r| r.body.clone()).collect())
            .unwrap_or_default()
    }
}
