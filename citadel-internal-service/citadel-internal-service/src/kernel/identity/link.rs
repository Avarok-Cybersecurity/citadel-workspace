//! The identity a password account's owner chose for its apps: an account registered with a typed
//! password has no pin (pin.rs), so nothing says which identity its app sessions may sign in with.
//! Written only by an `IdentityUnlock` naming the account, whose sender showed both: the
//! identity's password in that request, and the account by being attached to its session. Kept
//! beside the pin in the account's own byte map, where no `LocalDB*` request can reach it.

use citadel_sdk::prelude::{NodeRemote, Ratchet};

const KEY: &str = "_AGENT_IDENTITY_LINK";
const SUB_KEY: &str = "id_fp";
const SELF_PEER_CID: u64 = 0;

pub(crate) async fn store<R: Ratchet>(
    remote: &NodeRemote<R>,
    cid: u64,
    id_fp: &str,
) -> Result<(), String> {
    remote
        .account_manager()
        .get_persistence_handler()
        .store_byte_map_value(cid, SELF_PEER_CID, KEY, SUB_KEY, id_fp.as_bytes().to_vec())
        .await
        .map(|_previous| ())
        .map_err(|err| err.into_string())
}

pub(crate) async fn load<R: Ratchet>(
    remote: &NodeRemote<R>,
    cid: u64,
) -> Result<Option<String>, String> {
    let stored = remote
        .account_manager()
        .get_persistence_handler()
        .get_byte_map_value(cid, SELF_PEER_CID, KEY, SUB_KEY)
        .await
        .map_err(|err| err.into_string())?;
    stored
        .map(|bytes| String::from_utf8(bytes).map_err(|_| format!("account {cid}'s identity link")))
        .transpose()
}
