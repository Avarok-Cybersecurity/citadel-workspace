//! Messages addressed to one device of an account, and a roster the test changes as it goes:
//! for tests about accounts with several devices.

use crate::delivery::DeviceDirectory;
use crate::MessageMetadata;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::fmt;
use std::sync::{Arc, Mutex};

/// Device `device` of account `cid`.
#[derive(
    Copy, Clone, Debug, Default, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize,
)]
pub struct Address {
    pub cid: u64,
    pub device: u8,
}

impl fmt::Display for Address {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}/{}", self.cid, self.device)
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct DeviceMessage {
    pub source: Address,
    pub destination: Address,
    pub id: u64,
    pub contents: Vec<u8>,
}

impl MessageMetadata for DeviceMessage {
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
    /// Zero: one process, stores lost together.
    fn initial_message_id() -> u64 {
        0
    }
    fn stored_peer(device: &Self::PeerId) -> Result<Vec<u8>, String> {
        crate::peer_by_serde(device)
    }
    fn peer_from_stored(bytes: &[u8]) -> Result<Self::PeerId, String> {
        crate::peer_from_serde(bytes)
    }
}

/// Each account's devices, as the test says. An account it never named is unknown (`None`).
#[derive(Clone, Default)]
pub struct Roster(Arc<Mutex<BTreeMap<u64, BTreeSet<Address>>>>);

impl Roster {
    pub fn of(devices: &[Address]) -> Self {
        let roster = Self::default();
        devices.iter().for_each(|d| roster.add(*d));
        roster
    }
    pub fn add(&self, device: Address) {
        let mut map = self.0.lock().expect("roster");
        map.entry(device.cid).or_default().insert(device);
    }
    pub fn remove(&self, device: Address) {
        let mut map = self.0.lock().expect("roster");
        map.entry(device.cid).or_default().remove(&device);
    }
}

impl DeviceDirectory<DeviceMessage> for Roster {
    fn devices_of(&self, account: &u64) -> Option<BTreeSet<Address>> {
        self.0.lock().expect("roster").get(account).cloned()
    }
}
