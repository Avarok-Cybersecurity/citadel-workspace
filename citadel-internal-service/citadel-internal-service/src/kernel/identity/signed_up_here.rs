//! That this device's copy of an account was made by a plain sign-up here (`Register`), kept in
//! the account's own byte map beside its pin (pin.rs). An account named `handle@domain` that
//! holds no pin may be an identity account whose pin is on the device that registered it; this
//! record says it is not. It is a permission: whatever has none is refused.
//!
//! The record is the digest of the account's P2P signing key in this very copy, so a copy put in
//! its place (a pairing, a recovery, a handover) does not inherit it. Written by `Register`
//! alone, from the request that was handled and nothing the server answered.

use citadel_sdk::prelude::{AccountSigningKey, Ratchet};
use citadel_user::account_manager::AccountManager;
use sha3::{Digest, Sha3_256};

pub(crate) const KEY: &str = "_AGENT_SIGNED_UP_HERE";
const SUB_KEY: &str = "p2p_key";
const SELF_PEER_CID: u64 = 0;
const VERSION: u8 = 1;

fn record_of(key: &AccountSigningKey) -> Vec<u8> {
    let mut record = vec![VERSION];
    record.extend(Sha3_256::digest(key.public_key()));
    record
}

/// Records that account `cid`'s copy was just made by a plain sign-up.
pub(crate) async fn store<R: Ratchet>(
    accounts: &AccountManager<R, R>,
    cid: u64,
) -> Result<(), String> {
    let key = accounts
        .p2p_signing_key(cid)
        .await
        .map_err(|err| err.into_string())?
        .ok_or("the account holds no P2P signing key")?;
    accounts
        .get_persistence_handler()
        .store_byte_map_value(cid, SELF_PEER_CID, KEY, SUB_KEY, record_of(&key))
        .await
        .map(|_previous| ())
        .map_err(|err| err.into_string())
}

/// Whether account `cid`'s copy was. Reads the key as it is held: one is never drawn here.
#[cfg(any(feature = "vpn", test))]
pub(crate) async fn holds<R: Ratchet>(
    accounts: &AccountManager<R, R>,
    cid: u64,
) -> Result<bool, String> {
    let accounts = accounts.get_persistence_handler();
    let stored = accounts
        .get_byte_map_value(cid, SELF_PEER_CID, KEY, SUB_KEY)
        .await
        .map_err(|err| err.into_string())?;
    let account = accounts
        .get_cnac_by_cid(cid)
        .await
        .map_err(|err| err.into_string())?;
    let held = account.and_then(|account| account.p2p_signing_key());
    Ok(matches!((stored, held), (Some(stored), Some(key)) if stored == record_of(&key)))
}

#[cfg(test)]
#[path = "signed_up_here_tests.rs"]
mod tests;
