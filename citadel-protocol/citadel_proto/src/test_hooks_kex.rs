//! A server that rewrites the protocol version a relayed key-exchange stage announces, as any
//! relay could: the version travels beside the stage, outside what the peers sign. It can also
//! alter the stage order a relayed stage asks for, inside the transfer the stage's signature
//! covers (`peer::kex_order`).

use super::lock;
use crate::proto::peer::peer_crypt::{KeyExchangeProcess, PeerNatInfo};
use embedded_semver::prelude::*;
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

static REWRITES: OnceLock<Mutex<HashMap<(u64, u8), u32>>> = OnceLock::new();
static ORDER_ALTERATIONS: OnceLock<Mutex<HashMap<(u64, u8), ()>>> = OnceLock::new();

/// Every Stage`stage` (0 or 1) the server relays to `recipient` from now on has the media bit of
/// its stage-order request flipped (the request's last byte, just before the version trailer).
pub fn alter_relayed_kex_order(recipient: u64, stage: u8) {
    let _ = lock(&ORDER_ALTERATIONS, HashMap::new).insert((recipient, stage), ());
}

fn alter_order(recipient: u64, stage: u8, transfer: &mut [u8]) {
    let altered = lock(&ORDER_ALTERATIONS, HashMap::new).contains_key(&(recipient, stage));
    // The request's bits sit before the version trailer (16-byte marker, 4-byte version).
    if let Some(at) = transfer.len().checked_sub(16 + 4 + 1).filter(|_| altered) {
        transfer[at] ^= 0b10;
    }
}

/// Every Stage`stage` (0, 1 or 2) the server relays to `recipient` from now on announces
/// `version` (major, minor, patch), whatever its sender announced.
pub fn rewrite_relayed_kex_version(recipient: u64, stage: u8, version: (u8, u8, u8)) {
    let version = Semver::new(version.0 as _, version.1 as _, version.2 as _)
        .to_u32()
        .expect("a version that fits");
    let _ = lock(&REWRITES, HashMap::new).insert((recipient, stage), version);
}

static GIVEN: OnceLock<Mutex<HashMap<u64, PeerNatInfo>>> = OnceLock::new();

/// Where the server last told `recipient` its peer is, and behind which NAT.
pub fn address_given_to(recipient: u64) -> Option<PeerNatInfo> {
    lock(&GIVEN, HashMap::new).get(&recipient).cloned()
}

/// Called by a server relaying `stage` to `recipient`: the version it relays beside it (and the
/// stage, altered as [`alter_relayed_kex_order`] asked).
pub(crate) fn relayed_kex_version(
    recipient: u64,
    stage: &mut KeyExchangeProcess,
    sent: u32,
) -> u32 {
    if let KeyExchangeProcess::Stage1(_, Some(info), _, _)
    | KeyExchangeProcess::Stage2(_, Some(info), _) = stage
    {
        let _ = lock(&GIVEN, HashMap::new).insert(recipient, info.clone());
    }
    let stage = match stage {
        KeyExchangeProcess::Stage0(transfer, ..) => {
            alter_order(recipient, 0, transfer);
            0
        }
        KeyExchangeProcess::Stage1(transfer, ..) => {
            alter_order(recipient, 1, transfer);
            1
        }
        KeyExchangeProcess::Stage2(..) => 2,
        KeyExchangeProcess::HolePunchFailed => return sent,
    };
    lock(&REWRITES, HashMap::new)
        .get(&(recipient, stage))
        .copied()
        .unwrap_or(sent)
}
