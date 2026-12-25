//! The file key a session signs in with, and the ones a phrase gives.

use super::{account, vault_of, Vault};
use citadel_sdk::prelude::{NodeRemote, Ratchet, RevfsKey};

/// The key of this agent's account `username`, on the server it is registered to. The CID is
/// the account's permanent one (`username_to_cid`), which the sign-in keeps. Roots sealed under a
/// key adopted from this device's other agent are first sealed again under this agent's own.
/// Without a root that opens here, the key that agent handed over (file_keys.rs).
pub(crate) async fn session_key<R: Ratchet>(
    vault: Option<&Vault>,
    remote: &NodeRemote<R>,
    username: &str,
) -> Result<RevfsKey, String> {
    let cid = remote
        .account_manager()
        .get_persistence_handler()
        .get_cid_by_username(username);
    let vault = vault_of(vault)?;
    let domain = crate::kernel::recovery_domain::of_account(remote, cid).await?;
    let own = own_key(vault, remote, cid, &domain.to_string()).await;
    let Err(why) = own else {
        return own;
    };
    match vault.file_keys().await?.of(cid).first() {
        Some(lent) => Ok(lent.key()),
        None => Err(why),
    }
}

/// The key of the account's root, as this agent holds it.
async fn own_key<R: Ratchet>(
    vault: &Vault,
    remote: &NodeRemote<R>,
    cid: u64,
    domain: &str,
) -> Result<RevfsKey, String> {
    let keys = vault.keys().await?;
    let _records = vault.accounts.records.lock().await;
    if account::reseal(remote, &keys, cid).await? {
        citadel_sdk::logging::info!(target: "citadel", "[RE-VFS] Account {cid}'s roots are written again under this agent's vault key");
    }
    account::establish(remote, &keys, cid, domain).await
}

/// The seed a phrase's words encode, as the SDK issued them (at registration, or regenerated).
pub(crate) fn seed_of_words(words: &[String]) -> Result<zeroize::Zeroizing<[u8; 32]>, String> {
    let typed = zeroize::Zeroizing::new(words.join(" "));
    citadel_sdk::prelude::RecoverySeed::parse(&typed)
        .map(|seed| zeroize::Zeroizing::new(*seed.as_bytes()))
        .map_err(|err| format!("the phrase does not read back: {}", err.into_string()))
}

/// The key the phrase's seed gives `username`'s account (its server's domain is bound in the
/// phrase), for a phrase sign-in on a device that holds no root for the account yet.
pub(crate) fn phrase_key<R: Ratchet>(
    remote: &NodeRemote<R>,
    username: &str,
    phrase: &citadel_sdk::prelude::RecoveryPhrase,
) -> Result<RevfsKey, String> {
    let cid = remote
        .account_manager()
        .get_persistence_handler()
        .get_cid_by_username(username);
    account::key_of(phrase.seed().as_bytes(), phrase.canonical_domain(), cid)
}
