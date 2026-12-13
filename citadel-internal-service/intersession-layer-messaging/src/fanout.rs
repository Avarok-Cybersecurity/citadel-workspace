//! The account-level record of each message: which device streams carry it and which of them
//! acknowledged it. Pure; `fanout_ilm.rs` does the reading, writing and sending.
//!
//! A message to an account is queued once per device, in each device's own stream, under that
//! stream's id. The record ties those copies together: the message is delivered when the
//! [`DeliveryPolicy`] says so (reported: fanout_report.rs), and the record goes when it is
//! [`settled`].

use crate::behind::BehindBook;
use crate::delivery::{settled, DeliveryPolicy, Target};
use crate::MessageMetadata;
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(bound = "M: Serialize + serde::de::DeserializeOwned")]
pub struct Fanout<M: MessageMetadata> {
    pub serial: u64,
    pub account: M::AccountId,
    /// The contents and sender, from which a copy for a device that joins is made.
    pub message: M,
    pub recipients: Vec<Target<M>>,
    /// The sender's own other devices' copies.
    pub own: Vec<Target<M>>,
    pub reported: bool,
}

/// A change to a record's targets that the directory calls for.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Change<M: MessageMetadata> {
    Join {
        serial: u64,
        device: M::PeerId,
    },
    Leave {
        serial: u64,
        device: M::PeerId,
        id: M::MessageId,
    },
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(bound = "M: Serialize + serde::de::DeserializeOwned")]
pub struct FanoutBook<M: MessageMetadata> {
    pub next_serial: u64,
    /// In the order the messages were sent: a joining device receives them in this order.
    pub records: Vec<Fanout<M>>,
    /// Not stored (behind.rs says why); this record's bytes are as they were.
    #[serde(skip)]
    pub behind: BehindBook<M::PeerId>,
}

impl<M: MessageMetadata> Default for FanoutBook<M> {
    fn default() -> Self {
        Self {
            next_serial: 0,
            records: Vec::new(),
            behind: BehindBook::default(),
        }
    }
}

impl<M: MessageMetadata> Fanout<M> {
    fn targets_mut(&mut self) -> impl Iterator<Item = &mut Target<M>> {
        self.recipients.iter_mut().chain(self.own.iter_mut())
    }

    fn holds(&self, device: &M::PeerId) -> bool {
        self.recipients
            .iter()
            .chain(&self.own)
            .any(|t| t.device == *device)
    }
}

impl<M: MessageMetadata + Clone> FanoutBook<M> {
    /// Records `message` to `account`, queued as `targets` (device, id in its stream).
    pub fn open(
        &mut self,
        account: M::AccountId,
        message: M,
        targets: Vec<(M::PeerId, M::MessageId)>,
    ) -> u64 {
        let serial = self.next_serial;
        self.next_serial += 1;
        let mut record = Fanout {
            serial,
            account,
            message,
            recipients: Vec::new(),
            own: Vec::new(),
            reported: false,
        };
        for (device, id) in targets {
            record.add(device, id);
        }
        self.records.push(record);
        serial
    }

    /// Marks `ids` in `device`'s stream acknowledged. Returns the ids no record holds.
    pub fn acknowledge(&mut self, device: M::PeerId, ids: &[M::MessageId]) -> Vec<M::MessageId> {
        let mut unrecorded = Vec::new();
        for id in ids {
            let target = self
                .records
                .iter_mut()
                .flat_map(|r| r.targets_mut())
                .find(|t| t.device == device && t.id == *id);
            match target {
                Some(t) => t.acked = true,
                None => unrecorded.push(*id),
            }
        }
        unrecorded
    }

    /// What `devices_of` calls for: devices to add to each record and copies to withdraw.
    pub fn plan(
        &self,
        devices_of: impl Fn(&M::AccountId) -> Option<BTreeSet<M::PeerId>>,
        local: M::PeerId,
    ) -> Vec<Change<M>> {
        let own_account = M::account_of(&local);
        let own_devices = devices_of(&own_account);
        let mut changes = Vec::new();
        for record in &self.records {
            let mut wanted: Option<BTreeSet<M::PeerId>> = None;
            if let Some(devices) = devices_of(&record.account) {
                wanted.get_or_insert_with(BTreeSet::new).extend(devices);
            }
            if let Some(devices) = own_devices
                .as_ref()
                .filter(|_| record.account != own_account)
            {
                wanted
                    .get_or_insert_with(BTreeSet::new)
                    .extend(devices.iter().copied());
            }
            let Some(mut wanted) = wanted else { continue };
            wanted.remove(&local);
            for t in record.recipients.iter().chain(&record.own) {
                let known = if M::account_of(&t.device) == record.account {
                    devices_of(&record.account).is_some()
                } else {
                    own_devices.is_some()
                };
                if known && !wanted.contains(&t.device) {
                    changes.push(Change::Leave {
                        serial: record.serial,
                        device: t.device,
                        id: t.id,
                    });
                }
            }
            for device in wanted.into_iter().filter(|d| !record.holds(d)) {
                changes.push(Change::Join {
                    serial: record.serial,
                    device,
                });
            }
        }
        changes
    }

    pub fn record(&self, serial: u64) -> Option<&Fanout<M>> {
        self.records.iter().find(|r| r.serial == serial)
    }

    pub fn joined(&mut self, serial: u64, device: M::PeerId, id: M::MessageId) {
        if let Some(r) = self.records.iter_mut().find(|r| r.serial == serial) {
            r.add(device, id);
        }
    }

    pub fn left(&mut self, serial: u64, device: M::PeerId) {
        if let Some(r) = self.records.iter_mut().find(|r| r.serial == serial) {
            r.recipients.retain(|t| t.device != device);
            r.own.retain(|t| t.device != device);
        }
    }

    pub fn renumbered(&mut self, device: M::PeerId, old: M::MessageId, new: M::MessageId) {
        self.records
            .iter_mut()
            .flat_map(|r| r.targets_mut())
            .filter(|t| t.device == device && t.id == old)
            .for_each(|t| t.id = new);
    }

    /// Records now delivered by `policy` and not yet reported: (serial, account, message).
    pub fn to_report(&self, policy: &dyn DeliveryPolicy<M>) -> Vec<(u64, M::AccountId, M)> {
        self.records
            .iter()
            .filter(|r| !r.reported && policy.delivered(&r.recipients))
            .map(|r| (r.serial, r.account, r.message.clone()))
            .collect()
    }

    pub fn reported(&mut self, serial: u64) {
        if let Some(r) = self.records.iter_mut().find(|r| r.serial == serial) {
            r.reported = true;
        }
    }

    /// Drops every settled record that was reported and is owed to no device that is behind.
    /// Returns whether any went.
    pub fn drop_settled(&mut self) -> bool {
        let before = self.records.len();
        let behind = &self.behind;
        self.records
            .retain(|r| !(r.reported && settled(&r.recipients, &r.own)) || behind.owes(r.serial));
        before != self.records.len()
    }
}

impl<M: MessageMetadata> Fanout<M> {
    fn add(&mut self, device: M::PeerId, id: M::MessageId) {
        let target = Target {
            device,
            id,
            acked: false,
        };
        if M::account_of(&device) == self.account {
            self.recipients.push(target);
        } else {
            self.own.push(target);
        }
    }
}

#[cfg(all(test, feature = "testing"))]
#[path = "fanout_tests.rs"]
mod tests;
