//! What an account's old copy kept (its conversations, its unsent messages, its server), carried
//! over to the copy a pairing puts in its place.
//!
//! All of it is the account record's own byte map, and the SDK saves the new record with an
//! empty one. So the map is first written to the agent's own record (CID 0), then put back into
//! the new record in one write: an agent stopped in between puts it back when it starts. Where
//! both have an entry, the new record's stands.

use crate::kernel::identity::signed_up_here;
use citadel_sdk::prelude::Ratchet;
use citadel_user::backend::PersistenceHandler;
use citadel_user::misc::AccountError;
use std::collections::HashMap;

/// The agent's own record, which no session and no window's request for an account names.
const AGENT: u64 = 0;
const KEY: &str = "_AGENT_PAIRING_SET_ASIDE";
const SUB_KEY: &str = "byte_map";

/// Peer, then key, then sub-key: the SDK's `AccountState::byte_map`.
type ByteMap = HashMap<u64, HashMap<String, HashMap<String, Vec<u8>>>>;

/// Keeps what account `cid` holds until `put_back`. Anything still set aside from an earlier
/// pairing goes back first, so it is never overwritten.
pub(crate) async fn set_aside<R: Ratchet>(
    accounts: &PersistenceHandler<R, R>,
    cid: u64,
) -> Result<(), String> {
    put_back(accounts, cid).await?;
    let Some(account) = accounts.get_cnac_by_cid(cid).await.map_err(text)? else {
        return Ok(());
    };
    let kept = bincode2::serialize(&account.read().byte_map).map_err(|err| err.to_string())?;
    accounts
        .store_byte_map_value(AGENT, cid, KEY, SUB_KEY, kept)
        .await
        .map(|_previous| ())
        .map_err(text)
}

/// Gives account `cid` what was set aside for it, if anything was. The copy set aside goes only
/// once the account's record is saved.
pub(crate) async fn put_back<R: Ratchet>(
    accounts: &PersistenceHandler<R, R>,
    cid: u64,
) -> Result<(), String> {
    let kept = accounts
        .get_byte_map_value(AGENT, cid, KEY, SUB_KEY)
        .await
        .map_err(text)?;
    let Some(kept) = kept else {
        return Ok(());
    };
    let mut kept: ByteMap = bincode2::deserialize(&kept).map_err(|err| err.to_string())?;
    // Of the old copy alone: the new one was not made by a sign-up here.
    for keys in kept.values_mut() {
        let _of_the_old_copy = keys.remove(signed_up_here::KEY);
    }
    if let Some(account) = accounts.get_cnac_by_cid(cid).await.map_err(text)? {
        fill(&mut account.write().byte_map, kept);
        accounts.save_cnac(&account).await.map_err(text)?;
    }
    accounts
        .remove_byte_map_value(AGENT, cid, KEY, SUB_KEY)
        .await
        .map(|_removed| ())
        .map_err(text)
}

/// Whether a pairing cut short left anything of account `cid` set aside, its roots included.
pub(crate) async fn holds<R: Ratchet>(
    accounts: &PersistenceHandler<R, R>,
    cid: u64,
) -> Result<bool, String> {
    accounts
        .get_byte_map_value(AGENT, cid, KEY, SUB_KEY)
        .await
        .map(|kept| kept.is_some())
        .map_err(text)
}

/// At start: finishes what a pairing cut short left set aside.
pub(crate) async fn put_back_all<R: Ratchet>(
    accounts: &PersistenceHandler<R, R>,
) -> Result<(), String> {
    for account in accounts.get_clients_metadata(None).await.map_err(text)? {
        put_back(accounts, account.cid).await?;
    }
    Ok(())
}

fn fill(into: &mut ByteMap, kept: ByteMap) {
    for (peer, keys) in kept {
        let into = into.entry(peer).or_default();
        for (key, values) in keys {
            let into = into.entry(key).or_default();
            for (sub_key, value) in values {
                let _standing = into.entry(sub_key).or_insert(value);
            }
        }
    }
}

fn text(err: AccountError) -> String {
    err.into_string()
}

#[cfg(test)]
#[path = "set_aside_tests.rs"]
mod tests;
