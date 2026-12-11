//! The messengers on each device's channels, and what the test reads from the SDK's events.

use super::{Peer, Signed, DEADLINE};
use crate::mailbox_support::{Path, Svc};
use citadel_multipath::memory::{MemAccountState, MemClock, MemCrypto, MemEnv, MemOutboxStore};
use citadel_multipath::messenger::{Inbound, Limits, Messenger, Outcome, SendOpts};
use citadel_multipath::outbox::RetryPolicy;
use citadel_multipath::server::MailboxStore;
use citadel_multipath::{DeviceId, FrameLink, PathId};
use citadel_sdk::prelude::*;

/// Test values: retries far apart so nothing resends mid-test.
pub const LIMITS: Limits = Limits {
    retry: RetryPolicy {
        first_ms: 600_000,
        max_ms: 600_000,
    },
    outbox_cap: 1024,
    max_recipients: 64,
    outbox_bytes_cap: 1 << 24,
    inbox_cap: 1024,
    take_batch: 8,
    commit_attempts: 8,
};
/// What the SDK tells the devices a ring did not bind (`ANSWERED_ON_ANOTHER_DEVICE`).
pub const ANSWERED_ELSEWHERE: &str = "Answered on another device";

pub type Node = Messenger<Path, Peer, MemAccountState, MemCrypto, MemEnv, MemOutboxStore>;
pub type Conn = CitadelClientServerConnection<StackedRatchet>;

/// What a device keeps across its sessions: its account state and its outbox.
#[derive(Default)]
pub struct Kept(pub MemAccountState, pub MemOutboxStore);

pub async fn open(signed: Signed, kept: &Kept, stream: u32) -> (Conn, Node) {
    let env = MemEnv::new(MemClock::default(), stream);
    let crypto = MemCrypto(signed.device);
    let (account, store) = (kept.0.clone(), kept.1.clone());
    let node = Messenger::open(LIMITS, signed.path, account, crypto, env, store).await;
    (signed.conn, node.expect("the messenger opens"))
}

pub fn bodies(inbound: &Inbound) -> Vec<Vec<u8>> {
    inbound.received.iter().map(|r| r.body.clone()).collect()
}

pub async fn over(node: &mut Node, from: PathId) -> Vec<Vec<u8>> {
    let frame = match from {
        PathId::Peer(device) => {
            let path = node.peer_mut(device).expect("a direct path");
            let frame = tokio::time::timeout(DEADLINE, path.recv()).await;
            frame.map(|f| f.map_err(|e| format!("{e:?}")))
        }
        PathId::Server => {
            let frame = tokio::time::timeout(DEADLINE, node.server_mut().recv()).await;
            frame.map(|f| f.map_err(|e| format!("{e:?}")))
        }
    };
    let frame = frame.expect("a frame within the deadline");
    let inbound = node.on_frame(from, frame.expect("a frame")).await;
    let inbound = inbound.expect("accepted");
    node.commit(&inbound.received).await.expect("committed");
    bodies(&inbound)
}

pub fn ring(event: NodeResult<StackedRatchet>) -> Option<PeerSignal> {
    match event {
        NodeResult::PeerEvent(PeerEvent {
            event:
                offer @ PeerSignal::PostConnect {
                    invitee_response: None,
                    ..
                },
            ..
        }) => Some(offer),
        _ => None,
    }
}

pub fn answered_elsewhere(event: NodeResult<StackedRatchet>) -> Option<String> {
    match event {
        NodeResult::PeerEvent(PeerEvent {
            event:
                PeerSignal::PostConnect {
                    invitee_response: Some(PeerResponse::Err(Some(why))),
                    ..
                },
            ..
        }) => Some(why),
        _ => None,
    }
}

pub async fn send(bob: &mut Node, to: DeviceId, body: &[u8]) -> Vec<(DeviceId, Outcome)> {
    let _ = bob.refresh_directory(to.cid).await;
    let report = bob.send(to.cid, body, SendOpts { ttl: None }).await;
    let mut per_device = report.expect("sent").per_device;
    per_device.sort_by_key(|(device, _)| *device);
    per_device
}

pub async fn directory(svc: &Svc, of: DeviceId) -> Vec<DeviceId> {
    let devices = svc.store.devices(of.cid).await.expect("the directory");
    let mut ids: Vec<DeviceId> = devices.into_iter().map(|(id, _)| id).collect();
    ids.sort();
    ids
}

pub async fn until_directory(svc: &Svc, of: DeviceId, expected: &[DeviceId]) {
    for _ in 0..200 {
        if directory(svc, of).await == expected {
            return;
        }
        tokio::time::sleep(std::time::Duration::from_millis(25)).await;
    }
    panic!("the directory stayed {:?}", directory(svc, of).await);
}
