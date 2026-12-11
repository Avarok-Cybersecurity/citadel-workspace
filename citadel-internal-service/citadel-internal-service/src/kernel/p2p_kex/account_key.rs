//! Reading the account's P2P signing key at Connect.

use citadel_sdk::prelude::{AccountSigningKey, NodeRemote, Ratchet};

/// The account's key, drawn and saved by the SDK if its record predates the key. A record that
/// cannot be read is logged at error level and the session goes unsigned: still encrypted, and
/// shown to its peers as unverified, rather than refused.
pub(crate) async fn account_key<R: Ratchet>(
    remote: &NodeRemote<R>,
    cid: u64,
) -> Option<AccountSigningKey> {
    match remote.account_manager().p2p_signing_key(cid).await {
        Ok(Some(key)) => Some(key),
        Ok(None) => {
            citadel_sdk::logging::error!(target: "citadel", "[Connect] {cid}: no client account record holds a P2P signing key; this session's key exchanges go unsigned");
            None
        }
        Err(err) => {
            citadel_sdk::logging::error!(target: "citadel", "[Connect] {cid}: the P2P signing key could not be read ({err}); this session's key exchanges go unsigned");
            None
        }
    }
}

impl<T: citadel_internal_service_connector::io_interface::IOInterface, R: Ratchet>
    crate::kernel::CitadelWorkspaceService<T, R>
{
    /// Makes `key` account `cid`'s P2P signing key: in its saved record, and in its session if
    /// one is live, so the next key exchange signs with it. A handover's one key change.
    pub(crate) async fn install_account_key(
        &self,
        cid: u64,
        key: AccountSigningKey,
    ) -> Result<(), String> {
        self.remote()
            .account_manager()
            .replace_p2p_signing_key(cid, key.clone())
            .await
            .map_err(|err| format!("the account key was not replaced: {}", err.into_string()))?;
        if let Some(session) = self.server_connection_map.write().get_mut(&cid) {
            session.p2p_kex_signer = Some(key);
        }
        Ok(())
    }
}
