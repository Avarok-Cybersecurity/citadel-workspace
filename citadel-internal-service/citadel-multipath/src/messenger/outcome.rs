//! What a send returns: each device's copy, the devices skipped and why, or the refusal.

use crate::ids::{Cid, DeviceId, MessageId, Ttl};
use crate::outbox::OutboxRefusal;
use crate::path::Deposit;
use crate::state::{CryptoError, StateError, Unverified};
use alloc::string::String;
use alloc::vec::Vec;

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct SendOpts {
    /// Clamped by the server to its configured cap (M2). `None` retries until
    /// acknowledged.
    pub ttl: Option<Ttl>,
}

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum Route {
    Direct,
    Forward,
}

/// Where one device's copy stands when `send` returns. Delivery itself is
/// confirmed later, by the device's ack, as `Event::Delivered`.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum Outcome {
    Sent(Route),
    Stored(Deposit),
    /// No path can carry it now; it goes out when one comes up.
    Held,
    /// A path refused it; the outbox tries again on schedule.
    Retrying {
        down: bool,
    },
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Report {
    pub id: MessageId,
    pub per_device: Vec<(DeviceId, Outcome)>,
    /// Listed devices no copy was sealed to, and why.
    pub skipped: Vec<(DeviceId, Unverified)>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum SendError {
    /// The recipient's devices are unknown and the server is unreachable.
    NoDirectory(Cid),
    /// The recipient has no devices to send to.
    NoDevices(Cid),
    /// The recipient lists devices, but none verifies under its identity: nothing was sealed.
    NoVerifiedDevices {
        cid: Cid,
        skipped: Vec<(DeviceId, Unverified)>,
    },
    /// A group send named no member.
    NoRecipients,
    /// More recipient devices than one send may seal for (`Limits::max_recipients`). Refused
    /// before any seq is minted.
    TooManyRecipients {
        devices: usize,
        cap: usize,
    },
    Outbox(OutboxRefusal),
    Crypto(CryptoError),
    State(StateError),
    /// Minted and queued in memory, so it still goes out, but not durably
    /// stored: a restart before its ack would lose it.
    NotDurable {
        report: Report,
        why: String,
    },
}
