//! State, split by type (part 2.4, M1): what every device of an account
//! shares, and what only one device may hold.
//!
//! `Account` has no field that can hold key material and nothing in
//! `DeviceCrypto` returns any, so "same account, same state, minus crypto" is
//! enforced by the types rather than by care.

use crate::ids::{Cid, Cursor, DeviceId, Seq};
use crate::path::{DeviceKey, DeviceSet, Listing, SealedNotice};
use crate::wire::{Header, SealedEnvelope};
use alloc::collections::BTreeMap;
use alloc::vec::Vec;
use minicbor::{Decode, Encode};

/// Shared by every device of one account. No key material.
#[derive(Clone, Debug, Default, PartialEq, Eq, Encode, Decode)]
pub struct Account {
    #[n(0)]
    pub devices: DeviceSet,
    /// Each device's mailbox position, acknowledged to the server.
    #[n(1)]
    pub cursors: BTreeMap<DeviceId, Cursor>,
    /// Last seq assigned, per (this account's sending device, recipient device).
    #[n(2)]
    pub send_seq: BTreeMap<(DeviceId, DeviceId), Seq>,
    /// Durable delivered frontier, per (this account's receiving device, sender device).
    #[n(3)]
    pub delivered: BTreeMap<(DeviceId, DeviceId), Seq>,
    /// What the user has read, per (receiving device, sender device).
    #[n(4)]
    pub read: BTreeMap<(DeviceId, DeviceId), Seq>,
    /// Acks a receiving device owes a sender device, up to this seq, until a path that reaches
    /// the sender sends them: the wake path keeps what it took with only the mailbox.
    #[n(5)]
    pub owed_acks: BTreeMap<(DeviceId, DeviceId), Seq>,
}

#[derive(Copy, Clone, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Encode, Decode)]
pub struct Version(#[n(0)] pub u64);

#[derive(Clone, Debug, Default, PartialEq, Eq, Encode, Decode)]
pub struct Versioned<T> {
    #[n(0)]
    pub version: Version,
    #[n(1)]
    pub value: T,
}

impl Versioned<Account> {
    /// The row a durable `AccountState` keeps, behind the wire's version byte.
    pub fn to_row(&self) -> Vec<u8> {
        crate::wire::encode_versioned(self)
    }

    pub fn from_row(row: &[u8]) -> Result<Self, crate::wire::WireError> {
        crate::wire::decode_versioned(row)
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum StateError {
    /// Another device committed first. Load again and redo the change.
    Conflict,
    Io(alloc::string::String),
}

pub trait AccountState {
    async fn load(&self) -> Result<Versioned<Account>, StateError>;
    /// Compare-and-swap: `Conflict` if the stored version is not `expect`.
    async fn commit(&self, expect: Version, next: Account) -> Result<Version, StateError>;
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum CryptoError {
    /// Not sealed to this device, or altered in transit.
    Rejected,
    Malformed,
    /// The served revocation list is older than one already seen for the account: what a
    /// server hiding a revocation serves.
    StaleRevocations {
        kept: u64,
        served: u64,
    },
    /// The served revocation list does not parse, or is not signed by the account's identity.
    RevocationsUnverified,
}

/// Why a listed device is not sealed to. The sender's judgement, never the server's.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum Unverified {
    /// Its account's identity is not pinned here.
    Unpinned,
    /// Its certificate is not the account identity's, or names another device.
    Certificate,
    /// Its certified device key did not sign its published mailbox key.
    MailboxKey,
    /// The account's revocation list revokes it.
    Revoked,
    /// Its published key does not parse.
    Malformed,
}

/// Per listed device, in the listing's order: sealed to, or why not.
pub type Admission = Result<(), Unverified>;

/// Per device, never shared: ratchets and this device's long-term key.
pub trait DeviceCrypto {
    fn device(&self) -> DeviceId;
    /// Seal `plain` to the device holding `to`, binding `header`.
    fn seal_for(
        &mut self,
        to: &DeviceKey,
        header: Header,
        plain: &[u8],
    ) -> Result<SealedEnvelope, CryptoError>;
    /// Open an envelope sealed to this device, checking its header binding.
    fn open(&mut self, env: &SealedEnvelope) -> Result<Vec<u8>, CryptoError>;
    /// Open a notice sealed to this device; the bytes are an encoded `Notice`.
    fn open_notice(&mut self, notice: &SealedNotice) -> Result<Vec<u8>, CryptoError>;
    /// Which of `cid`'s listed devices may be sealed to, one `Admission` per entry. The served
    /// list is judged first: one older than the newest seen for `cid`, or one that does not
    /// verify, refuses the whole listing; a newer one becomes the newest seen.
    fn admit(&mut self, cid: Cid, listing: &Listing) -> Result<Vec<Admission>, CryptoError>;
}
