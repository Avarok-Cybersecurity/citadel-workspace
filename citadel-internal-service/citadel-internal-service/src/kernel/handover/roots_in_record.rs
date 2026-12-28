//! An account record in hand, opened for the recovery roots in it and written back with this
//! agent's own among them, before it is taken.

use super::known_accounts::{key_digest, Known};
use super::page_records::merged;
use super::ports::store_error;
use super::takeover::{NO_PEER, VALUES};
use super::Refusal;
use crate::kernel::revfs_seed::InRecord;
use crate::kernel::server_host;
use citadel_sdk::prelude::Ratchet;
use citadel_user::client_account::ClientNetworkAccount;
use citadel_user::serialization::SyncIO;
use std::collections::HashMap;

pub(super) struct RootsInRecord<R: Ratchet> {
    account: ClientNetworkAccount<R, R>,
    pub(super) entries: InRecord,
    /// The record as it came: written back as it is when no root was put into it.
    record: Vec<u8>,
}

impl<R: Ratchet> RootsInRecord<R> {
    pub(super) fn read(cid: u64, record: Vec<u8>) -> Result<Self, Refusal> {
        let account = ClientNetworkAccount::<R, R>::deserialize_from_owned_vector(record.clone())
            .map_err(store_error)?;
        if account.get_cid() != cid {
            return Err(store_error("an account record filed under another CID"));
        }
        let entries = InRecord::of(account.read().byte_map.clone());
        Ok(Self {
            account,
            entries,
            record,
        })
    }

    /// What the record says that this agent remembers of an account (known_accounts.rs).
    pub(super) fn known(&self) -> Known {
        let server = self.entries.edit(|map| {
            let host = server_host::in_record(map).map(server_host::validated);
            (host.and_then(Result::ok), false)
        });
        let key = self.account.p2p_signing_key();
        Known {
            key: key.map(|key| key_digest(&key.public_key())),
            server,
        }
    }

    /// The address its server was reached at when it registered.
    pub(super) fn address(&self) -> String {
        self.account.get_connect_info().addr.to_string()
    }

    /// The account's own values: what `LocalDB*` reads and writes.
    pub(super) fn values(&self) -> HashMap<String, Vec<u8>> {
        self.entries.edit(|map| {
            let values = map.get(&NO_PEER).and_then(|keys| keys.get(VALUES));
            (values.cloned().unwrap_or_default(), false)
        })
    }

    /// Adds what `own`, the version this one takes the place of, has of a person's (page_records.rs).
    pub(super) fn add_what_a_person_made(&self, cid: u64, own: &Self) {
        let add = merged(cid, &own.values(), &self.values()).add;
        self.entries.edit(|map| {
            let changed = !add.is_empty();
            let values = map.entry(NO_PEER).or_default();
            values.entry(VALUES.to_string()).or_default().extend(add);
            ((), changed)
        });
    }

    pub(super) fn written(self) -> Result<Vec<u8>, Refusal> {
        let Some(changed) = self.entries.changed() else {
            return Ok(self.record);
        };
        self.account.write().byte_map = changed;
        self.account.generate_proper_bytes().map_err(store_error)
    }
}
