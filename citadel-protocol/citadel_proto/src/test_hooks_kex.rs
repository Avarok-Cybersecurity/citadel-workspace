//! A server that rewrites the protocol version a relayed key-exchange stage announces, as any
//! relay could: the version travels beside the stage, outside what the peers sign.

use super::lock;
use crate::proto::peer::peer_crypt::KeyExchangeProcess;
use embedded_semver::prelude::*;
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

static REWRITES: OnceLock<Mutex<HashMap<(u64, u8), u32>>> = OnceLock::new();

/// Every Stage`stage` (0, 1 or 2) the server relays to `recipient` from now on announces
/// `version` (major, minor, patch), whatever its sender announced.
pub fn rewrite_relayed_kex_version(recipient: u64, stage: u8, version: (u8, u8, u8)) {
    let version = Semver::new(version.0 as _, version.1 as _, version.2 as _)
        .to_u32()
        .expect("a version that fits");
    let _ = lock(&REWRITES, HashMap::new).insert((recipient, stage), version);
}

/// Called by a server relaying `stage` to `recipient`: the version it relays beside it.
pub(crate) fn relayed_kex_version(recipient: u64, stage: &KeyExchangeProcess, sent: u32) -> u32 {
    let stage = match stage {
        KeyExchangeProcess::Stage0(..) => 0,
        KeyExchangeProcess::Stage1(..) => 1,
        KeyExchangeProcess::Stage2(..) => 2,
        KeyExchangeProcess::HolePunchFailed => return sent,
    };
    lock(&REWRITES, HashMap::new)
        .get(&(recipient, stage))
        .copied()
        .unwrap_or(sent)
}
