//! One account's device mailbox, shared by the fake agents of its devices: a deposit lands in
//! every other enrolled device's box, in order, until that device commits it. It also stands in
//! for the server's directory as those devices read it: their own listing, and their peers'.

use super::super::MailboxCopy;
use citadel_user::device_cert::DeviceId;
use parking_lot::Mutex;
use std::collections::BTreeMap;

/// A deposit for another account: the member, the body, and its TTL.
pub(super) type ForOthers = (u64, Vec<u8>, Option<u64>);

#[derive(Default)]
pub(super) struct FakeMailbox {
    boxes: Mutex<BTreeMap<DeviceId, Vec<MailboxCopy>>>,
    seq: Mutex<u64>,
    peers: Mutex<BTreeMap<u64, Vec<DeviceId>>>,
    /// What the account deposited for other accounts' devices (wake.rs), by account.
    pub(super) for_others: Mutex<Vec<ForOthers>>,
}

impl FakeMailbox {
    /// `device` is listed for the account from now on, with a box of its own.
    pub(super) fn enrol(&self, device: DeviceId) {
        self.boxes.lock().entry(device).or_default();
    }

    /// `device` is no longer listed: revoked, its box gone.
    pub(super) fn remove(&self, device: DeviceId) {
        self.boxes.lock().remove(&device);
    }

    /// The server lists `devices` for the peer account `cid` from now on.
    pub(super) fn list_peer(&self, cid: u64, devices: &[DeviceId]) {
        self.peers.lock().insert(cid, devices.to_vec());
    }

    /// `of`'s admitted listing as device `me` of account `cid` reads it: its own account's other
    /// devices, or what `list_peer` gave; a peer given none lists none, like one predating
    /// publish-at-sign-in.
    pub(super) fn listing(&self, cid: u64, of: u64, me: DeviceId) -> Option<Vec<DeviceId>> {
        if of == cid {
            return Some(self.others(me));
        }
        self.peers.lock().get(&of).cloned()
    }

    /// The account's listed devices other than `me`.
    pub(super) fn others(&self, me: DeviceId) -> Vec<DeviceId> {
        self.boxes
            .lock()
            .keys()
            .copied()
            .filter(|d| *d != me)
            .collect()
    }

    pub(super) fn deposit(&self, cid: u64, from: DeviceId, body: Vec<u8>) {
        let seq = {
            let mut seq = self.seq.lock();
            *seq += 1;
            *seq
        };
        for (device, items) in self.boxes.lock().iter_mut() {
            if *device != from {
                items.push(MailboxCopy {
                    from_cid: cid,
                    from_device: from,
                    seq,
                    body: body.clone(),
                });
            }
        }
    }

    /// Another account `cid`'s deposit from its device `from`: in every device's box.
    pub(super) fn deposit_from(&self, cid: u64, from: DeviceId, body: Vec<u8>) {
        let seq = {
            let mut seq = self.seq.lock();
            *seq += 1;
            *seq
        };
        for items in self.boxes.lock().values_mut() {
            items.push(MailboxCopy {
                from_cid: cid,
                from_device: from,
                seq,
                body: body.clone(),
            });
        }
    }

    /// Account `cid`'s deposit for account `to`: its own other devices', or another account's.
    pub(super) fn deposit_for(
        &self,
        cid: u64,
        to: u64,
        from: DeviceId,
        body: Vec<u8>,
        ttl_ms: Option<u64>,
    ) {
        if to == cid {
            assert_eq!(
                ttl_ms, None,
                "a copy for this account's devices is sent until acked"
            );
            self.deposit(cid, from, body);
        } else {
            self.for_others.lock().push((to, body, ttl_ms));
        }
    }

    pub(super) fn take(&self, me: DeviceId) -> Vec<MailboxCopy> {
        self.boxes.lock().get(&me).cloned().unwrap_or_default()
    }

    pub(super) fn commit(&self, me: DeviceId, through: &[(u64, DeviceId, u64)]) {
        if let Some(items) = self.boxes.lock().get_mut(&me) {
            items.retain(|item| {
                !through.iter().any(|(cid, device, seq)| {
                    item.from_cid == *cid && item.from_device == *device && item.seq <= *seq
                })
            });
        }
    }
}
