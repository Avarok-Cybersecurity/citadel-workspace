//! Whom the unattended account accepts as peers and its exit serves: the file's names, or every
//! member the workspace server says holds Use VPN (07 §7.10). The shell around [`Held`]: the wall
//! clock, the server's answers as they arrive, and the waits a first ask takes.

use citadel_internal_service_types::InternalServiceRequest;
use citadel_sdk::prelude::SessionSecuritySettings;
use citadel_sdk::vpn::citadel_vpn::Audience;
use parking_lot::Mutex;
use std::collections::BTreeSet;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::mpsc::UnboundedSender;

use super::answer::{reply, Acceptance, Asked};
use super::held::{Held, Standing, FIRST_ASK_WAITS};
use super::served::Served;

/// How often a first ask looks for its verdict while it waits.
const WAIT_STEP: Duration = Duration::from_millis(100);

pub(super) enum Who {
    Named(Acceptance),
    Workspace(Held),
}

/// The wall clock, in milliseconds since the epoch.
pub(super) fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|since| u64::try_from(since.as_millis()).unwrap_or(u64::MAX))
        .unwrap_or(0)
}

impl Who {
    #[cfg_attr(not(target_os = "linux"), allow(dead_code))]
    pub(super) fn audience(&self) -> Audience {
        match self {
            Self::Named(_) => Audience::Named,
            Self::Workspace(_) => Audience::Workspace,
        }
    }

    /// Whether `cid` is served now.
    #[cfg_attr(not(target_os = "linux"), allow(dead_code))]
    pub(super) fn serves(&self, cid: u64, now_ms: u64) -> bool {
        match self {
            Self::Named(accepted) => accepted.accepts(cid),
            Self::Workspace(held) => held.standing(cid, now_ms) == Standing::Yes,
        }
    }

    /// The peers told the exit serves them.
    pub(super) fn users(&self, now_ms: u64) -> BTreeSet<u64> {
        match self {
            Self::Named(accepted) => accepted.cids().clone(),
            Self::Workspace(held) => held.users(now_ms),
        }
    }

    /// The accounts the workspace server is asked about; none for named peers.
    pub(super) fn asks(&self) -> Option<Vec<u64>> {
        match self {
            Self::Named(_) => None,
            Self::Workspace(held) => Some(held.asks()),
        }
    }
}

/// Answers `peer`'s ask once the server's first verdict on it has come, or the wait is over:
/// accepted only on a yes.
pub(super) fn decide_later(
    who: Arc<Mutex<Who>>,
    what: Asked,
    (me, peer): (u64, u64),
    settings: SessionSecuritySettings,
    decided: UnboundedSender<InternalServiceRequest>,
) {
    drop(crate::rt::spawn(async move {
        let deadline = tokio::time::Instant::now() + FIRST_ASK_WAITS + WAIT_STEP;
        let yes = loop {
            let standing = match &*who.lock() {
                Who::Workspace(held) => held.standing(peer, now_ms()),
                Who::Named(_) => Standing::No,
            };
            if standing != Standing::Waiting || tokio::time::Instant::now() >= deadline {
                break standing == Standing::Yes;
            }
            tokio::time::sleep(WAIT_STEP).await;
        };
        log::info!(target: "citadel", "[VPN] unattended: {peer} asked {what:?}; accepted: {yes}");
        let _ = decided.send(reply(what, me, peer, yes, settings));
    }));
}

/// Ends each served client the server's verdicts no longer allow, and joins again each that
/// they allow again.
pub(super) async fn recheck(who: &Mutex<Who>, served: &Served) {
    let recheck = match &*who.lock() {
        Who::Workspace(held) => held.recheck(&served.audience(), &served.outside(), now_ms()),
        Who::Named(_) => return,
    };
    for (peer, reason) in recheck.end {
        served.end(peer, reason).await;
    }
    for peer in recheck.readmit {
        served.readmit(peer);
    }
}
