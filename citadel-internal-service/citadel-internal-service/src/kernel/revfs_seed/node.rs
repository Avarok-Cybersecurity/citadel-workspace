//! A re-key pass on the node (rekey.rs is the pass itself). It runs in a full session only (the
//! server drops a recovery console's RE-VFS traffic), alone (usage.rs), and is started at every
//! full sign-in, after a regeneration, when a peer connects, and when a pull meets an object
//! that still waits. It does nothing when no object waits.
//!
//! The node reads an account's key from its session (`key_source`), so each step points the
//! session's key at the key that step uses (node_ports.rs), and the pass restores the current
//! key when it ends. A retired root is never dropped: this device knows only the objects it
//! stored itself, and another device of the account may have stored one that needs it.

use super::account;
use super::index::{self, IndexEntry};
use super::keyring::VaultKeys;
use super::node_ports::NodePorts;
use super::rekey::{self, Keys};
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::logging::{info, warn};
use citadel_sdk::prelude::{NodeRemote, Ratchet, SessionScope};

/// Starts a pass for `cid` in the background, unless one cannot run now.
pub(crate) fn resume<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
) {
    let this = this.clone();
    drop(crate::telemetry::span::spawn_in_current_span(async move {
        if let Err(err) = pass(&this, cid).await {
            warn!(target: "citadel", "[RE-VFS] The re-key of account {cid} did not run: {err}");
        }
    }));
}

async fn pass<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
) -> Result<(), String> {
    let Some(vault) = this.revfs_vault.get() else {
        return Ok(());
    };
    let full = this
        .server_connection_map
        .read()
        .get(&cid)
        .map(|conn| conn.sign_in.scope == SessionScope::Full);
    if full != Some(true) {
        return Ok(());
    }
    let remote = this.remote();
    let domain = crate::kernel::recovery_domain::of_account(remote, cid)
        .await?
        .to_string();
    let vault_keys = vault.keys().await?;
    // Signed in with a file key another agent of this device handed over: that one, which has the
    // root, seals the objects again.
    if !account::opens(remote, &vault_keys, cid).await? {
        return Ok(());
    }
    // Looked at first without holding the account: a pass with nothing to do never refuses a
    // window's request. Read again once held, as a regeneration may have come between.
    let (_keys, waiting) = load_waiting(remote, &vault_keys, cid, &domain).await?;
    if waiting.is_empty() {
        return Ok(());
    }
    let Some(_alone) = vault.accounts.begin_rekey(cid) else {
        return Ok(());
    };
    let (keys, waiting) = load_waiting(remote, &vault_keys, cid, &domain).await?;
    let ports = NodePorts { this, vault, cid };
    if !waiting.is_empty() {
        let report = rekey::run(&ports, &keys, waiting).await;
        let outcome = match report.finished() {
            true => "every waiting object is re-keyed",
            false => "the old root is kept for the rest",
        };
        info!(target: "citadel", "[RE-VFS] Re-keyed {} object(s) of account {cid}; {} failed; unreachable: {:?}; {outcome}", report.rekeyed, report.failed.len(), report.unreachable);
        for (location, _path, why) in &report.failed {
            warn!(target: "citadel", "[RE-VFS] An object of account {cid} at {location:?} was not re-keyed: {why}");
        }
    }
    // The current root as stored now: a regeneration during the pass may have replaced it.
    ports.point_at(&account::establish(remote, &vault_keys, cid, &domain).await?)
}

/// The account's keys, and the index entries not settled under the current one.
async fn load_waiting<R: Ratchet>(
    remote: &NodeRemote<R>,
    vault_keys: &VaultKeys,
    cid: u64,
    domain: &str,
) -> Result<(Keys, Vec<IndexEntry>), String> {
    let roots = account::load(remote, vault_keys, cid)
        .await?
        .ok_or_else(|| super::NO_ROOT.to_string())?;
    let keys = Keys {
        current: account::key_of(&roots.current, domain, cid)?,
        retired: roots
            .retired
            .iter()
            .map(|root| account::key_of(root, domain, cid))
            .collect::<Result<_, _>>()?,
    };
    let waiting = rekey::pending(&index::load(remote, cid).await?, keys.current.id());
    Ok((keys, waiting))
}
