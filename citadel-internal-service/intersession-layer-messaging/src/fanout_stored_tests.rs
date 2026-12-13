//! The stored fan-out record keeps each copy's device, for a queue id whose wire form drops it
//! (as the agent's `PeerAddress` does), and still reads the first format.
//!
//! Controls: store devices with `peer_by_serde` (the wire form) in `targets_out` → the first two
//! cases fail; drop the first-format branch of `decode` → the third does.

use super::*;
use crate::fanout::Change;
use serde::{Deserializer, Serializer};
use std::collections::BTreeSet;
use std::fmt;

/// A device of account `cid` whose wire form is the cid alone, like `PeerAddress`.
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
        Ok(vec![device.device, device.cid as u8])
    }
    fn peer_from_stored(bytes: &[u8]) -> Result<Wired, String> {
        match bytes {
            [device, cid] => Ok(Wired {
                cid: u64::from(*cid),
                device: *device,
            }),
            other => Err(format!("{} bytes", other.len())),
        }
    }
}

const ALICE: Wired = Wired { cid: 1, device: 0 };
const PHONE: Wired = Wired { cid: 2, device: 0 };
const LAPTOP: Wired = Wired { cid: 2, device: 1 };

fn book() -> FanoutBook<Msg> {
    let mut book = FanoutBook::default();
    let message = Msg::construct_from_parts(ALICE, Wired::default(), 0, vec![7]);
    book.open(2, message, vec![(PHONE, 5), (LAPTOP, 9)]);
    book.acknowledge(LAPTOP, &[9]);
    book
}

fn both(account: &u64) -> Option<BTreeSet<Wired>> {
    (*account == 2).then(|| BTreeSet::from([PHONE, LAPTOP]))
}

#[test]
fn a_second_device_reads_back_as_itself() {
    let back: FanoutBook<Msg> = decode(&encode(&book()).expect("encoded")).expect("decoded");
    let devices: Vec<(Wired, u64, bool)> = back.records[0]
        .recipients
        .iter()
        .map(|t| (t.device, t.id, t.acked))
        .collect();
    assert_eq!(devices, vec![(PHONE, 5, false), (LAPTOP, 9, true)]);
    assert_eq!(back.next_serial, 1);
}

/// What sent each message twice: a record read back with the laptop's copy named the phone's
/// called for the laptop to be joined again.
#[test]
fn a_restart_calls_for_no_second_copy() {
    let back: FanoutBook<Msg> = decode(&encode(&book()).expect("encoded")).expect("decoded");
    let joins: Vec<Change<Msg>> = back
        .plan(both, ALICE)
        .into_iter()
        .filter(|c| matches!(c, Change::Join { .. }))
        .collect();
    assert!(joins.is_empty(), "{joins:?}");
}

#[test]
fn a_record_in_the_first_format_still_loads_as_first_devices() {
    let first = bincode2::serialize(&book()).expect("the first format");
    let back: FanoutBook<Msg> = decode(&first).expect("decoded");
    let devices: Vec<Wired> = back.records[0]
        .recipients
        .iter()
        .map(|t| t.device)
        .collect();
    assert_eq!(devices, vec![PHONE, PHONE], "read as it always was");
    let again: FanoutBook<Msg> = decode(&encode(&back).expect("rewritten")).expect("decoded");
    assert_eq!(again.records[0].recipients.len(), 2);
}

#[test]
fn a_newer_or_torn_record_is_refused_not_misread() {
    assert!(decode::<Msg>(b"ILMF\x03rest").is_err());
    assert!(decode::<Msg>(b"ILMF").is_err());
}
