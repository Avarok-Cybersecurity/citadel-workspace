//! Two devices of one account send to us in turn, each from its own store.
//!
//! Each device numbers its messages from its own store (`initial_message_id`), so the second
//! device's ids repeat what the first already delivered. Under a `PeerId` that names only the
//! account, they fall under the first device's frontier and `safe_to_ack` calls them
//! duplicates: acknowledged, never delivered. A `PeerId` that names the device (the connector's
//! `PeerAddress { cid, device }`) gives each device its own frontier.
//! (`docs/MULTI-DEVICE-SESSIONS.md` in the workspace, "ILM queues per device".)

use intersession_layer_messaging::testing::{test_queues, InMemoryBackend, InMemoryNetwork};
use intersession_layer_messaging::IlmOptions;
use intersession_layer_messaging::{MessageMetadata, ILM};
use serde::{Deserialize, Serialize};
use std::fmt;
use std::time::Duration;

const ACCOUNT: u64 = 7;
const FIRST: [u8; 16] = [0; 16];
const SECOND: [u8; 16] = [2; 16];
const US: Address = Address {
    cid: 9,
    device: FIRST,
};
const EACH: usize = 4;

#[derive(
    Copy, Clone, Debug, Default, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize,
)]
struct Address {
    cid: u64,
    device: [u8; 16],
}

impl fmt::Display for Address {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}/{:02x}", self.cid, self.device[0])
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct Message {
    source: Address,
    destination: Address,
    id: u64,
    contents: Vec<u8>,
}

impl MessageMetadata for Message {
    type PeerId = Address;
    type MessageId = u64;
    type Contents = Vec<u8>;
    type AccountId = u64;

    fn account_of(device: &Address) -> u64 {
        device.cid
    }

    fn source_id(&self) -> Address {
        self.source
    }

    fn destination_id(&self) -> Address {
        self.destination
    }

    fn message_id(&self) -> u64 {
        self.id
    }

    fn contents(&self) -> &Vec<u8> {
        &self.contents
    }

    fn construct_from_parts(
        source: Address,
        destination: Address,
        id: u64,
        contents: impl Into<Vec<u8>>,
    ) -> Self {
        Self {
            source,
            destination,
            id,
            contents: contents.into(),
        }
    }

    /// Zero on every device, so the second device's ids repeat the first's exactly.
    fn initial_message_id() -> u64 {
        0
    }
    fn stored_peer(device: &Self::PeerId) -> Result<Vec<u8>, String> {
        intersession_layer_messaging::peer_by_serde(device)
    }
    fn peer_from_stored(bytes: &[u8]) -> Result<Self::PeerId, String> {
        intersession_layer_messaging::peer_from_serde(bytes)
    }
}

/// What the application receives when the first device sends `EACH` messages and then, from
/// its own store, the second does; each device is addressed as `address(device)`. The second
/// takes over the first one's route, as a channel moving from one device to the other does.
async fn delivered(address: fn([u8; 16]) -> Address) -> Vec<(u8, u64)> {
    let network = InMemoryNetwork::<Message>::new();
    let (tx, mut inbox) = citadel_io::tokio::sync::mpsc::unbounded_channel::<Message>();
    let us = network.add_peer(US).await;
    let _us = ILM::new(
        InMemoryBackend::new(),
        tx,
        us,
        IlmOptions::LEGACY,
        test_queues(),
    )
    .await
    .expect("construct our ILM");
    let mut got = Vec::new();
    for device in [FIRST, SECOND] {
        let wire = network.add_peer(address(device)).await;
        let (sink, _) = citadel_io::tokio::sync::mpsc::unbounded_channel::<Message>();
        let sender = ILM::new(
            InMemoryBackend::new(),
            sink,
            wire,
            IlmOptions::LEGACY,
            test_queues(),
        )
        .await
        .expect("construct the device's ILM");
        for n in 0..EACH {
            let text = format!("device {} message {n}", device[0]).into_bytes();
            sender.send_to(US, text).await.expect("send");
        }
        // Everything this device sent is in, or the wait shows what was lost.
        while let Ok(Some(message)) =
            citadel_io::tokio::time::timeout(Duration::from_secs(3), inbox.recv()).await
        {
            got.push((message.contents[7], message.id));
        }
        sender
            .shutdown(Duration::from_secs(2))
            .await
            .expect("shut the device's ILM down");
    }
    got
}

fn everything() -> Vec<(u8, u64)> {
    let ids = 0..EACH as u64;
    let first = ids.clone().map(|id| (b'0', id));
    let second = ids.map(|id| (b'2', id));
    first.chain(second).collect()
}

/// The bug, reproduced: the account alone as the `PeerId` loses messages. This is the control for the test
/// below, which differs only in the address.
#[citadel_io::tokio::test]
async fn under_an_account_only_peer_id_the_second_devices_messages_are_lost_as_duplicates() {
    let got = delivered(|_| Address {
        cid: ACCOUNT,
        device: FIRST,
    })
    .await;
    // The receiver answers the second device's resync with its frontier, so some of that
    // device's messages are numbered past it and get through; none arrives under its own number,
    // which the first device used.
    let first: Vec<_> = everything().into_iter().take(EACH).collect();
    assert_eq!(got[..EACH], first[..], "the first device's messages arrive");
    let second = &everything()[EACH..];
    assert!(
        second.iter().all(|message| !got.contains(message)),
        "a second-device message arrived under its own number: {got:?}"
    );
    assert!(got.len() < 2 * EACH, "none was lost: {got:?}");
}

#[citadel_io::tokio::test]
async fn under_a_device_address_every_message_arrives_once() {
    let got = delivered(|device| Address {
        cid: ACCOUNT,
        device,
    })
    .await;
    assert_eq!(got, everything());
}
