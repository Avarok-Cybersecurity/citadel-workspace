//! Giving the server the account's revocation list, and with it the identity key every device
//! certificate is checked against: on a revoke, and before the root certifies anything the
//! server is later asked to check (a wake key at push registration), and as an exit run from a
//! start-up file signs in (vpn/unattended).

use crate::kernel::p2p_kex::standing::Standing;
use crate::kernel::pairing::approve::root_of;
use crate::kernel::CitadelWorkspaceService;
use citadel_sdk::prelude::device_cert::RevocationList;
use citadel_sdk::prelude::{AccountSigningKey, DeviceManagementExt, Ratchet};

const NOT_THE_ROOT: &str =
    "only the primary device, which holds the account's identity, publishes it";

/// Gives the server the root's current list (an empty one at epoch 0 before it revoked
/// anything), so it holds the identity key. The list it already holds changes nothing there.
pub(crate) async fn publish_identity<T, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    root: &AccountSigningKey,
) -> Result<(), String> {
    let list = this
        .device_standings()?
        .change(cid, |standing| {
            root_of(standing)
                .map_err(|_| NOT_THE_ROOT.to_string())?
                .published_list(root)
                .map(|(next, list)| (Standing::Identity(next), list))
                .map_err(|err| err.to_string())
        })
        .await?;
    publish_revocations(this, cid, root.public_key(), &list)
        .await
        .map_err(|why| format!("the server was not given this account's identity: {why}"))
}

/// Gives the server the list: it refuses the revoked device's sign-in from now on (its bundle
/// is removed) and keeps the list for peers that never meet this device. The list is saved
/// here first, so a refusal (a server that is unreachable, or holds a newer list) leaves it in
/// force on this device and in its key exchanges, and the answer says why.
pub(crate) async fn publish_revocations<T, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    identity_key: Vec<u8>,
    list: &RevocationList,
) -> Result<(), String> {
    let handle = this
        .server_connection_map
        .read()
        .get(&cid)
        .map(|session| session.sign_in.handle.clone())
        .ok_or("this session is gone")?;
    match handle.publish_revocations(identity_key, list.clone()).await {
        Ok(removed) => {
            citadel_sdk::logging::info!(target: "citadel", "[Devices] {cid}: the server holds revocation list epoch {}; it removed {} device(s)", list.epoch, removed.len());
            Ok(())
        }
        Err(err) => {
            let why = err.into_string();
            citadel_sdk::logging::warn!(target: "citadel", "[Devices] {cid}: revocation list epoch {} was not published: {why}", list.epoch);
            Err(why)
        }
    }
}
