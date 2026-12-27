//! A turn-off that could not be saved (docs/plans/vpn/24): the VPN goes off all the same, the
//! agent keeps the word while it runs and saves it again, the helper is asked to keep it over a
//! restart, and the person is told when neither has it on disk.

use std::collections::HashMap;
use std::time::Duration;

use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, VpnSettings,
};
use citadel_sdk::prelude::Ratchet;
use parking_lot::Mutex;
use uuid::Uuid;

use super::respond::{view, Context};
use super::{block, consents, drive, ended, store};
use crate::kernel::conversations::kv::HostKv;
use crate::kernel::CitadelWorkspaceService;

/// How long the tunnel is given to be off before its page is answered: with what the helper is
/// asked besides, each with its own deadline, below the 30 seconds the page waits.
const OFF_WITHIN: Duration = Duration::from_secs(8);

/// The accounts whose VPN is off and whose settings on disk may still say that it is on.
#[derive(Debug, Default)]
pub(crate) struct Unsaved(Mutex<HashMap<u64, Lasts>>);

/// Whether a turn-off outlives a restart.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Lasts {
    /// The helper has it on disk, and tells the agent that starts next.
    WithTheHelper,
    /// Nothing on disk says it.
    WhileThisAgentRuns,
}

impl Unsaved {
    pub(crate) fn of(&self, cid: u64) -> Option<Lasts> {
        self.0.lock().get(&cid).copied()
    }

    pub(super) fn note(&self, cid: u64, lasts: Lasts) {
        self.0.lock().insert(cid, lasts);
    }

    /// The account's choice is on disk.
    pub(crate) fn forget(&self, cid: u64) {
        self.0.lock().remove(&cid);
    }
}

/// How long a turn-off lasts that the agent did not save, by whether the helper has it on disk.
pub(super) fn lasts(on_disk: bool) -> Lasts {
    match on_disk {
        true => Lasts::WithTheHelper,
        false => Lasts::WhileThisAgentRuns,
    }
}

/// Saves that the VPN of `cids` is off, once it is, and hears what the helper has to say of it.
/// What is not saved is given to the helper to keep. The answer: how long the turn-off lasts, if
/// it is not saved.
pub(super) async fn save<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cids: &[u64],
) -> Option<Lasts> {
    let mut unsaved = Vec::new();
    for cid in cids {
        if !ended::save_off(this, *cid).await {
            unsaved.push(*cid);
        }
    }
    let kept = match unsaved.is_empty() {
        true => None,
        false => Some(lasts(crate::kernel::requests::vpn_keep_off(this).await)),
    };
    let told = ended::told_by(&crate::kernel::requests::vpn_helper_now(this).await);
    let heard = ended::hear(this, told).await;
    let left = match (told.filter(|_| ended::turned_off(told)), heard) {
        // Saved for every account.
        (Some(_), Ok(())) => None,
        (Some(end), Err(_)) => Some(lasts(end.on_disk)),
        (None, _) => kept,
    };
    for cid in unsaved {
        match left {
            Some(lasts) => this.vpn_block.unsaved.note(cid, lasts),
            None => this.vpn_block.unsaved.forget(cid),
        }
    }
    if left == Some(Lasts::WhileThisAgentRuns) {
        log::error!(target: "citadel", "[VPN] VPN is off, and may be on again after a restart: that is saved nowhere");
    }
    left
}

/// Whether `request` turns off a VPN that is on, by what is saved, what runs and what `held` says
/// is blocked. A choice that cannot be read may be on.
pub(crate) async fn turns_it_off<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    request: &InternalServiceRequest,
    held: bool,
) -> bool {
    let InternalServiceRequest::SetVpnSettings { settings, .. } = request else {
        return false;
    };
    let runs = || {
        let tunnels = this.vpn_tunnels.lock();
        tunnels.get(&cid).is_some_and(|t| t.settings.enabled)
    };
    let known_on = held || this.vpn_block.unsaved.of(cid).is_some() || runs();
    if settings.enabled || known_on {
        return !settings.enabled;
    }
    let saved = store::load(&HostKv::account(this.host_io(), cid)).await;
    saved.map_or(true, |saved| saved.enabled)
}

/// Account `cid`'s VPN turned off although its settings were not saved as asked: whoever asks for
/// "off" gets it. Returns once the helper put everything back, or did not in time.
pub(crate) async fn all_the_same<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    request: &InternalServiceRequest,
    held: bool,
) {
    let InternalServiceRequest::SetVpnSettings { settings, .. } = request else {
        return;
    };
    // Before the tunnel ends: the refused write is in the store's memory, where it reads as saved.
    let unsaved = &this.vpn_block.unsaved;
    if unsaved.of(cid).is_none() {
        unsaved.note(cid, Lasts::WithTheHelper);
    }
    drive::set(this, cid, settings, None, held).await;
    let status = this.vpn_tunnels.lock().get(&cid).map(|t| t.status.clone());
    if let Some(mut status) = status {
        if !block::turned_off(&mut status, OFF_WITHIN).await {
            log::warn!(target: "citadel", "[VPN] {cid}'s VPN is being turned off, and the helper has not answered yet");
        }
    }
    let _lasts = save(this, &[cid]).await;
}

/// Whether `answer` is a refusal.
pub(crate) fn refused(answer: &InternalServiceResponse) -> bool {
    matches!(answer, InternalServiceResponse::VpnSettingsFailure(_))
}

/// The answer to `asked`, which turned the VPN off without being saved: what is saved with it off,
/// or `asked` itself where that cannot be read, and the agreements that can be.
pub(crate) async fn answer(
    cx: Context<'_>,
    cid: u64,
    request_id: Uuid,
    asked: &VpnSettings,
) -> InternalServiceResponse {
    let saved = store::load(cx.store).await;
    let settings = VpnSettings {
        enabled: false,
        ..saved.unwrap_or_else(|_unreadable| asked.clone())
    };
    let consents = consents::load(cx.store).await.unwrap_or_default();
    InternalServiceResponse::VpnSettings(view(&cx, cid, Some(request_id), settings, &consents))
}

#[cfg(test)]
#[path = "off_tests.rs"]
mod tests;
