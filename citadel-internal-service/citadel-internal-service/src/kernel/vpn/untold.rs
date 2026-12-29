//! The notice that the VPN stopped by itself, while nothing that shows notices is connected: it waits for the
//! first listener that comes, and only then does the end count as told.

use citadel_internal_service_types::vpn::VpnStopReason;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};

use super::ended_notice::{About, Again};
use crate::kernel::notices::NoticeHub;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct Waiting {
    about: About,
    why: VpnStopReason,
    /// Whose end it is, once that is known.
    tunnel: Option<u64>,
}

#[derive(Debug, Default)]
pub(crate) struct Untold(Mutex<Option<Waiting>>);

impl Untold {
    /// Tells that the VPN stopped by itself: whether a listener took it, for which it waits otherwise.
    pub(crate) fn tell(
        &self,
        hub: &NoticeHub,
        tunnel: Option<u64>,
        (about, why): (About, VpnStopReason),
    ) -> bool {
        let mut waiting = self.0.lock();
        if hub.is_heard() {
            hub.send_notice(&about.notice(why));
            *waiting = None;
            return true;
        }
        *waiting = Some(Waiting { about, why, tunnel });
        false
    }

    /// Whether the end of `tunnel` waits to be told. A tunnel's own notice is raised before its
    /// number is known here, and is that one's.
    pub(crate) fn waits_for(&self, tunnel: u64) -> bool {
        let mut waiting = self.0.lock();
        waiting
            .as_mut()
            .is_some_and(|waiting| *waiting.tunnel.get_or_insert(tunnel) == tunnel)
    }

    /// What waits, for the agent's store: a restart may come before a listener does, and the helper
    /// forgets an end once a new tunnel is up.
    pub(crate) fn waiting(&self) -> Option<Waiting> {
        self.0.lock().clone()
    }

    /// What waited when the agent ended waits on, unless something does already.
    pub(crate) fn waits_on(&self, left: Waiting) {
        self.0.lock().get_or_insert(left);
    }

    /// A listener came: it is told what waits, once, and in the past where the traffic is kept
    /// `again`. The end that is told with it.
    pub(crate) fn listener_came(&self, hub: &NoticeHub, again: Option<Again>) -> Option<u64> {
        let mut waiting = self.0.lock();
        if !hub.is_heard() {
            return None;
        }
        let Waiting { about, why, tunnel } = waiting.take()?;
        hub.send_notice(&match again {
            None => about.notice(why),
            Some(again) => about.notice_of_then(why, again),
        });
        tunnel
    }
}

#[cfg(test)]
#[path = "untold_tests.rs"]
mod tests;
