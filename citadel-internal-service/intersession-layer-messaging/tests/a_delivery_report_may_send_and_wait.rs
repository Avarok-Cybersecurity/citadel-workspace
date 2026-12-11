//! The layer above may send while ILM tells it of a delivery, and may wait for a lock of its own
//! that one of its sends holds.
//!
//! The report used to be made while ILM held its fan-out record, which every send to an account
//! takes. A report that sent (the agent telling its own devices) waited on itself, and a report
//! that took the conversation's lock waited on a send that held it: in both, the account's ILM
//! stopped for good. Now the record is saved and released before the report.

mod support;

use async_trait::async_trait;
use citadel_io::tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver, UnboundedSender};
use citadel_io::tokio::sync::{Mutex, Notify};
use citadel_io::tokio::time::timeout;
use intersession_layer_messaging::testing::{
    delivery_to, Address, DeviceMessage, InMemoryBackend, TEST_LIMITS,
};
use intersession_layer_messaging::{AckReport, IlmOptions, Queues, ILM};
use std::sync::{Arc, OnceLock, Weak};
use std::time::Duration;
use support::accounts::{Node, World};

const ALICE: Address = Address { cid: 1, device: 0 };
const BOB: u64 = 2;
const PHONE: Address = Address {
    cid: BOB,
    device: 0,
};
const PATIENCE: Duration = Duration::from_secs(8);

/// Takes `conversation` for each report, as the agent's store does; with `answer`, sends that
/// byte to the account on hearing of the first message, as the agent tells its own devices.
struct Above {
    conversation: Arc<Mutex<()>>,
    reporting: Arc<Notify>,
    answer: Option<u8>,
    node: OnceLock<Weak<Node>>,
    heard: UnboundedSender<u8>,
}

#[async_trait]
impl AckReport<DeviceMessage> for Above {
    async fn delivered(&self, _: u64, messages: &[DeviceMessage]) -> Result<(), String> {
        self.reporting.notify_one();
        let _conversation = self.conversation.lock().await;
        for m in messages {
            if let (Some(answer), Some(node)) = (self.answer, self.node.get()) {
                if m.contents != [answer] {
                    let node = node.upgrade().ok_or("alice is gone")?;
                    node.send_to_account(BOB, vec![answer], None)
                        .await
                        .map_err(|e| format!("{e:?}"))?;
                }
            }
            for b in &m.contents {
                self.heard.send(*b).map_err(|e| e.to_string())?;
            }
        }
        Ok(())
    }
}

async fn alice(world: &World, above: Arc<Above>) -> Arc<Node> {
    let (app, _) = unbounded_channel();
    let queues = Queues {
        limits: TEST_LIMITS,
        on_acknowledged: above.clone(),
        delivery: delivery_to(Arc::new(world.roster.clone())),
        numbering: Default::default(),
    };
    let node = ILM::new(
        InMemoryBackend::new(),
        app,
        world.network.add_peer(ALICE).await,
        IlmOptions::LEGACY,
        queues,
    )
    .await
    .expect("alice");
    let node = Arc::new(node);
    above.node.set(Arc::downgrade(&node)).expect("set once");
    node
}

fn above(answer: Option<u8>) -> (Arc<Above>, UnboundedReceiver<u8>) {
    let (heard, rx) = unbounded_channel();
    let above = Above {
        conversation: Arc::default(),
        reporting: Arc::default(),
        answer,
        node: OnceLock::new(),
        heard,
    };
    (Arc::new(above), rx)
}

async fn heard(rx: &mut UnboundedReceiver<u8>, n: usize) -> Vec<u8> {
    let mut got = Vec::new();
    while got.len() < n {
        match timeout(PATIENCE, rx.recv()).await {
            Ok(Some(b)) => got.push(b),
            _ => break,
        }
    }
    got.sort_unstable();
    got
}

/// Control: report while holding the record (save after the reports) → the second send never
/// returns.
#[citadel_io::tokio::test]
async fn a_send_holding_the_lock_a_report_waits_for_still_goes() {
    let (world, _) = World::new(&[ALICE, PHONE]);
    let (above, mut rx) = above(None);
    let alice = alice(&world, above.clone()).await;
    let (_phone, _inbox) = world.node(PHONE, &InMemoryBackend::new()).await;

    let held = above.conversation.clone().lock_owned().await;
    alice
        .send_to_account(BOB, vec![10], None)
        .await
        .expect("accepted");
    timeout(PATIENCE, above.reporting.notified())
        .await
        .expect("the phone's acknowledgement was never reported");
    timeout(PATIENCE, alice.send_to_account(BOB, vec![11], None))
        .await
        .expect("the send waited on the report, which waits on its lock")
        .expect("accepted");
    drop(held);
    assert_eq!(heard(&mut rx, 2).await, [10, 11]);
}

/// Control: as above → the report's own send never returns, and 20 is never heard.
#[citadel_io::tokio::test]
async fn a_report_that_sends_is_heard_and_so_is_what_it_sent() {
    let (world, _) = World::new(&[ALICE, PHONE]);
    let (above, mut rx) = above(Some(20));
    let alice = alice(&world, above).await;
    let (_phone, _inbox) = world.node(PHONE, &InMemoryBackend::new()).await;

    alice
        .send_to_account(BOB, vec![10], None)
        .await
        .expect("accepted");
    assert_eq!(heard(&mut rx, 2).await, [10, 20]);
}
