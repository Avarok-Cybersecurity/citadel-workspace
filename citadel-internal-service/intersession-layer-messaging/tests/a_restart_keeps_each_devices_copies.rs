//! A restart never sends a second device of an account its messages twice.
//!
//! The fan-out record was stored with the queue id's wire form, and the agent's `PeerAddress`
//! puts only its cid on the wire. Read back after a restart, the laptop's copies named the
//! phone, the record called for the laptop again, and the laptop received every message twice.
//! `Wired` here encodes on the wire as `PeerAddress` does.
//!
//! Control: write the record in the first format (bare bincode) in `fanout_stored::encode` →
//! the laptop's stream never empties: its copies are called for again after every one it takes.

use intersession_layer_messaging::delivery::DeviceDirectory;
use intersession_layer_messaging::testing::{
    delivery_to, InMemoryBackend, InMemoryNetwork, TEST_LIMITS,
};
use intersession_layer_messaging::{Backend, IlmOptions, MessageMetadata, Queues, ILM};
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use std::collections::BTreeSet;
use std::fmt;
use std::sync::Arc;
use std::time::Duration;

#[derive(Copy, Clone, Debug, Default, PartialEq, Eq, Hash, PartialOrd, Ord)]
struct Wired {
    cid: u64,
    device: u8,
}

impl fmt::Display for Wired {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}/{}", self.cid, self.device)
    }
}

impl Serialize for Wired {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        self.cid.serialize(serializer)
    }
}

impl<'de> Deserialize<'de> for Wired {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        u64::deserialize(deserializer).map(|cid| Wired { cid, device: 0 })
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct Msg {
    from: Wired,
    to: Wired,
    id: u64,
    contents: Vec<u8>,
}

impl MessageMetadata for Msg {
    type PeerId = Wired;
    type MessageId = u64;
    type Contents = Vec<u8>;
    type AccountId = u64;
    fn account_of(device: &Wired) -> u64 {
        device.cid
    }
    fn source_id(&self) -> Wired {
        self.from
    }
    fn destination_id(&self) -> Wired {
        self.to
    }
    fn message_id(&self) -> u64 {
        self.id
    }
    fn contents(&self) -> &Vec<u8> {
        &self.contents
    }
    fn construct_from_parts(from: Wired, to: Wired, id: u64, contents: impl Into<Vec<u8>>) -> Self {
        Self {
            from,
            to,
            id,
            contents: contents.into(),
        }
    }
    fn initial_message_id() -> u64 {
        0
    }
    fn stored_peer(device: &Wired) -> Result<Vec<u8>, String> {
        Ok([&device.cid.to_le_bytes()[..], &[device.device]].concat())
    }
    fn peer_from_stored(bytes: &[u8]) -> Result<Wired, String> {
        let (cid, device) = bytes.split_first_chunk::<8>().ok_or("short")?;
        match device {
            [device] => Ok(Wired {
                cid: u64::from_le_bytes(*cid),
                device: *device,
            }),
            _ => Err("long".to_string()),
        }
    }
}

const ALICE: Wired = Wired { cid: 1, device: 0 };
const BOB: u64 = 2;
const PHONE: Wired = Wired {
    cid: BOB,
    device: 0,
};
const LAPTOP: Wired = Wired {
    cid: BOB,
    device: 1,
};
const PATIENCE: Duration = Duration::from_secs(8);
const QUIET: Duration = Duration::from_millis(1500);

struct Bob;

impl DeviceDirectory<Msg> for Bob {
    fn devices_of(&self, account: &u64) -> Option<BTreeSet<Wired>> {
        Some(match *account {
            BOB => BTreeSet::from([PHONE, LAPTOP]),
            _ => BTreeSet::from([ALICE]),
        })
    }
}

type Node = ILM<
    Msg,
    InMemoryBackend<Msg>,
    citadel_io::tokio::sync::mpsc::UnboundedSender<Msg>,
    InMemoryNetwork<Msg>,
>;
type Inbox = citadel_io::tokio::sync::mpsc::UnboundedReceiver<Msg>;

async fn node(
    network: &InMemoryNetwork<Msg>,
    device: Wired,
    store: &InMemoryBackend<Msg>,
) -> (Node, Inbox) {
    let (app, inbox) = citadel_io::tokio::sync::mpsc::unbounded_channel::<Msg>();
    let (reports, _) = citadel_io::tokio::sync::mpsc::unbounded_channel::<(u64, Vec<Msg>)>();
    let queues = Queues {
        limits: TEST_LIMITS,
        on_acknowledged: Arc::new(reports),
        delivery: delivery_to(Arc::new(Bob)),
        numbering: Default::default(),
    };
    let node = ILM::new(
        store.clone(),
        app,
        network.add_peer(device).await,
        IlmOptions::LEGACY,
        queues,
    )
    .await
    .expect("a node");
    (node, inbox)
}

async fn support_eventually<F, Fut>(mut condition: F) -> bool
where
    F: FnMut() -> Fut,
    Fut: std::future::Future<Output = bool>,
{
    let deadline = citadel_io::tokio::time::Instant::now() + PATIENCE;
    while citadel_io::tokio::time::Instant::now() < deadline {
        if condition().await {
            return true;
        }
        citadel_io::tokio::time::sleep(Duration::from_millis(50)).await;
    }
    false
}

/// What arrives within `PATIENCE` until `n` have, then anything more within `QUIET`.
async fn receive(inbox: &mut Inbox, n: usize) -> Vec<u8> {
    let mut got = Vec::new();
    let deadline = citadel_io::tokio::time::Instant::now() + PATIENCE;
    while got.len() < n {
        match citadel_io::tokio::time::timeout_at(deadline, inbox.recv()).await {
            Ok(Some(m)) => got.extend_from_slice(&m.contents),
            _ => return got,
        }
    }
    while let Ok(Some(m)) = citadel_io::tokio::time::timeout(QUIET, inbox.recv()).await {
        got.extend_from_slice(&m.contents);
    }
    got
}

#[citadel_io::tokio::test]
async fn after_a_restart_the_laptop_receives_each_message_once() {
    let network = InMemoryNetwork::<Msg>::new();
    let store = InMemoryBackend::new();
    let (alice, _) = node(&network, ALICE, &store).await;
    let (_phone, mut phone) = node(&network, PHONE, &InMemoryBackend::new()).await;
    for byte in [10u8, 11] {
        alice
            .send_to_account(BOB, vec![byte], None)
            .await
            .expect("accepted");
    }
    assert_eq!(receive(&mut phone, 2).await, [10, 11]);

    network.disconnect_peer(ALICE).await;
    drop(alice);
    let (_alice, _) = node(&network, ALICE, &store).await;
    let (_laptop, mut laptop) = node(&network, LAPTOP, &InMemoryBackend::new()).await;
    assert_eq!(receive(&mut laptop, 2).await, [10, 11], "the laptop");
    // Long enough for the laptop's acknowledgements and the reconcile cycle after them, which
    // is when a record read back wrong called for the laptop's copies again.
    let emptied = support_eventually(|| async {
        store.get_pending_outbound().await.expect("read").is_empty()
    })
    .await;
    assert!(
        emptied,
        "the laptop's stream never emptied: its copies were called for again"
    );
    assert!(
        receive(&mut laptop, 0).await.is_empty(),
        "the laptop, again"
    );
    assert!(receive(&mut phone, 0).await.is_empty(), "the phone, again");
}
