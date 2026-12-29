//! An end the helper made by itself, or the person made outside this agent, that no tunnel of this
//! agent's heard of (docs/plans/vpn/24): the helper keeps it until it is said to be known here,
//! which it is once the person was told, or once "off" is saved.

use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::vpn::VpnStopReason;
use citadel_sdk::prelude::Ratchet;
use citadel_vpn_helper_client::wire::{Ended, Why};
use citadel_vpn_helper_client::HelperStatus;

use super::ended_notice::About;
use super::off::{lasts, Lasts};
use super::store::{self, Known, StoreError};
use crate::kernel::conversations::kv::HostKv;
use crate::kernel::CitadelWorkspaceService;

/// What `status` tells of an end.
pub(crate) fn told_by(status: &HelperStatus) -> Option<Ended> {
    match status {
        HelperStatus::Ready { ended, .. } => *ended,
        HelperStatus::Missing
        | HelperStatus::NeedsUpdate { .. }
        | HelperStatus::Busy
        | HelperStatus::RecoveryFailed { .. }
        | HelperStatus::NotTheAgent
        | HelperStatus::NotAuthorised => None,
    }
}

/// What the person is told of an end that is not their own; `None` for theirs.
pub(crate) fn reason(why: Why) -> Option<VpnStopReason> {
    match why {
        Why::TurnedOff => None,
        Why::WorkspaceAway => Some(VpnStopReason::WorkspaceAway),
        Why::AgentSilent | Why::AgentGone => Some(VpnStopReason::AgentSilent),
        Why::Unread => Some(VpnStopReason::HelperRefused),
    }
}

/// Whether the person turned VPN off outside this agent and nobody here has said so yet.
pub(crate) fn turned_off(ended: Option<Ended>) -> bool {
    ended.is_some_and(|ended| ended.why == Why::TurnedOff)
}

/// Hears of `ended` for account `cid`, before its VPN is shown or started: whether it stays off.
/// It does where that cannot be read or saved: nobody's VPN starts against their word.
pub(crate) async fn settle<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    ended: Option<Ended>,
) -> bool {
    let unsaved = &this.vpn_block.unsaved;
    if hear(this, ended).await.is_err() {
        unsaved.note(cid, lasts(ended.is_some_and(|ended| ended.on_disk)));
        return true;
    }
    if this.vpn_startup.is_some() {
        return turned_off(ended);
    }
    if turned_off(ended) {
        // Heard, it is on disk for every account.
        unsaved.forget(cid);
    } else if unsaved.of(cid).is_some() {
        let _saved = save_off(this, cid).await;
        return true;
    }
    let agent = HostKv::global(this.host_io());
    let account = HostKv::account(this.host_io(), cid);
    match store::keep_off(&agent, &account).await {
        Ok(off) => off,
        Err(why) => {
            log::error!(target: "citadel", "[VPN] {cid}'s VPN stays off: whether it was turned off is unreadable or not saved ({why:?})");
            true
        }
    }
}

/// Acts on `ended`, each end once: whoever comes second finds it done. An error is a turn-off
/// that is not saved.
pub(crate) async fn hear<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    ended: Option<Ended>,
) -> Result<(), StoreError> {
    let Some(ended) = ended else {
        return Ok(());
    };
    let mut unsaved = this.vpn_block.heard.lock().await;
    let turned_off = ended.why == Why::TurnedOff;
    let known = Known::from(ended);
    // The file asks for VPN at every start: only the command that turns it on ends the helper's word.
    if let Some(file) = this.vpn_startup.as_ref().filter(|_| turned_off) {
        turn_tunnels_off(this);
        if unsaved.replace(known) != Some(known) {
            file.say_it_stays_off(ended);
        }
        return Ok(());
    }
    let agent = HostKv::global(this.host_io());
    if !turned_off && this.vpn_startup.is_none() && this.vpn_block.untold.waits_for(ended.tunnel) {
        return Ok(());
    }
    match store::is_known(&agent, known).await {
        Ok(true) if *unsaved != Some(known) => {}
        Ok(seen) => {
            match reason(ended.why) {
                _ if seen => {}
                Some(why) => {
                    log::warn!(target: "citadel", "[VPN] what was in force ended {}s ago: {why:?}", ended.secs_ago);
                    let what = (About::nobody(), why);
                    let untold = &this.vpn_block.untold;
                    let told = untold.tell(&this.notices, Some(ended.tunnel), what);
                    // For a start-up file's agent the line above is enough.
                    if !told && this.vpn_startup.is_none() {
                        keep_untold(this).await;
                        return Ok(());
                    }
                }
                None => {
                    turn_tunnels_off(this);
                    log::info!(target: "citadel", "[VPN] VPN was turned off outside this agent, and stays off");
                }
            }
            let saved = store::know(&agent, known, turned_off).await;
            *unsaved = saved.is_err().then_some(known);
            if let Err(why) = saved {
                log::error!(target: "citadel", "[VPN] the last end is not saved, and is asked again: {why:?}");
                return if turned_off { Err(why) } else { Ok(()) };
            }
        }
        Err(why) => {
            log::error!(target: "citadel", "[VPN] whether the last end is known is unreadable: {why:?}");
            return if turned_off { Err(why) } else { Ok(()) };
        }
    }
    if !crate::kernel::requests::vpn_end_heard(this, ended.tunnel).await {
        log::warn!(target: "citadel", "[VPN] the helper will tell of the last end again");
    }
    Ok(())
}

/// One that is paused has nothing in force and may not have heard it.
fn turn_tunnels_off<T: IOInterface, R: Ratchet>(this: &CitadelWorkspaceService<T, R>) {
    for tunnel in this.vpn_tunnels.lock().values_mut() {
        tunnel.turn_off();
    }
}

/// Saves an end account `cid`'s own tunnel told of, and for the person's own turn-off that its VPN
/// is off: whether the helper may forget it.
pub(crate) async fn save<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    end: Known,
) -> bool {
    if end.turned_off && !save_off(this, cid).await {
        return false;
    }
    let waits = this.vpn_block.untold.waits_for(end.tunnel);
    if !end.turned_off && this.vpn_startup.is_none() && waits {
        keep_untold(this).await;
        return false;
    }
    if let Err(why) = store::know(&HostKv::global(this.host_io()), end, false).await {
        log::warn!(target: "citadel", "[VPN] the last end is not saved, and may be told twice: {why:?}");
    }
    true
}

async fn keep_untold<T: IOInterface + Sync, R: Ratchet>(this: &CitadelWorkspaceService<T, R>) {
    let Some(waiting) = this.vpn_block.untold.waiting() else {
        return;
    };
    let kept = store::keep_untold(&HostKv::global(this.host_io()), &waiting).await;
    if let Err(why) = kept {
        log::warn!(target: "citadel", "[VPN] that blocking ended may not be told after a restart: {why:?}");
    }
}

/// What an earlier run of the agent could tell nobody is told to who comes now.
pub(crate) async fn take_up_untold<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
) {
    match store::untold(&HostKv::global(this.host_io())).await {
        Ok(None) => {}
        Ok(Some(left)) => {
            this.vpn_block.untold.waits_on(left);
            listener_came(this);
        }
        Err(why) => {
            log::warn!(target: "citadel", "[VPN] whether an end waits to be told is unreadable: {why:?}");
        }
    }
}

/// Something that shows notices connected: it is told of an end that waits, which is known then.
pub(crate) fn listener_came<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
) {
    let this = this.clone();
    drop(crate::rt::spawn(async move {
        let _one = this.vpn_block.heard.lock().await;
        let again = this
            .vpn_tunnels
            .lock()
            .values()
            .find_map(|t| t.keeps_traffic());
        let Some(tunnel) = this.vpn_block.untold.listener_came(&this.notices, again) else {
            return;
        };
        let end = Known {
            tunnel,
            turned_off: false,
        };
        if let Err(why) = store::know(&HostKv::global(this.host_io()), end, false).await {
            log::warn!(target: "citadel", "[VPN] the last end is not saved, and may be told twice: {why:?}");
        }
        let _heard = crate::kernel::requests::vpn_end_heard(&this, tunnel).await;
    }));
}

/// Saves that the person turned account `cid`'s VPN off: whether it did.
pub(crate) async fn save_off<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
) -> bool {
    if this.vpn_startup.is_some() {
        return false;
    }
    let unsaved = &this.vpn_block.unsaved;
    let before = unsaved.of(cid);
    let there = match before {
        None => store::OffThere::IsSaved,
        Some(_) => store::OffThere::MayNotBeSaved,
    };
    match store::turn_off(&HostKv::account(this.host_io(), cid), there).await {
        Ok(()) => {
            unsaved.forget(cid);
            true
        }
        Err(why) => {
            unsaved.note(cid, before.unwrap_or(Lasts::WhileThisAgentRuns));
            log::error!(target: "citadel", "[VPN] {cid}'s VPN is off, and that is not saved: {why:?}");
            false
        }
    }
}

#[cfg(test)]
#[path = "ended_tests.rs"]
mod tests;
