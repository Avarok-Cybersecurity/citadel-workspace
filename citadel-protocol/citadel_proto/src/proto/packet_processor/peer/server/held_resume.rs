//! Whether a server routes a peer's resume of a parked link (reattach v3, P2P.md §6.3).
//!
//! A resume is for the end that holds the link parked. A server knows an end holds it when it
//! told that very session to: it sent it the park notice for the presenter's device, over the
//! route that session made. Two ends that both lost their sessions both carry the link and both
//! present, and neither holds. Ends from `PEER_RESUME_SAFE_SINCE` settle that between
//! themselves; an earlier end can end the resumed link on its side alone. So under
//! `HeldResumes::Vouched` a resume the server cannot vouch for is routed only between two ends
//! from that release on, and is otherwise refused at once: the presenter's carried link ends and
//! the pair links again by a key exchange.
//!
//! `judge` decides from what the server knows and does nothing else; `verdict` gathers it.

use crate::constants::{protocol_version_at_least, PEER_RESUME_SAFE_SINCE};
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::session::CitadelSession;
use crate::proto::session_map::SessionKey;
use citadel_crypt::ratchets::Ratchet;
use citadel_types::proto::HeldResumes;
use std::collections::HashSet;

/// The devices whose links one session was told to hold, by the park notice of each.
#[derive(Default)]
pub(crate) struct ToldToHold {
    devices: HashSet<SessionKey>,
    /// A notice went unrecorded at `MAX`: what this session was told is not known in full.
    incomplete: bool,
}

impl ToldToHold {
    /// The most devices recorded for one session.
    pub(crate) const MAX: usize = 1024;

    pub(crate) fn tell(&mut self, device: SessionKey) {
        if self.devices.len() < Self::MAX || self.devices.contains(&device) {
            let _ = self.devices.insert(device);
        } else {
            self.incomplete = true;
        }
    }

    /// The pair resumed or linked again: the notice is spent.
    pub(crate) fn settle(&mut self, device: SessionKey) {
        let _ = self.devices.remove(&device);
    }

    fn told(&self, device: SessionKey) -> Told {
        match (self.devices.contains(&device), self.incomplete) {
            (true, _) => Told::Yes,
            (false, false) => Told::No,
            (false, true) => Told::Unknown,
        }
    }
}

/// Whether a park notice told a session to hold: it was sent, and the session it reached is
/// the one the pair's route was made with. A later session of the same device had no such link.
pub(crate) fn reached_the_holder<I: PartialEq>(
    sent: bool,
    route_made_with: Option<I>,
    reached: I,
) -> bool {
    sent && route_made_with == Some(reached)
}

/// Whether the server told a session to hold a device's link.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) enum Told {
    Yes,
    No,
    /// The server recorded only part of what it told that session.
    Unknown,
}

/// What a server knows when a resume is presented to one session of the contact.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) struct Presented {
    /// The protocol version the presenter's session reported.
    pub(crate) presenter: Option<u32>,
    /// The protocol version the contact's session reported.
    pub(crate) contact: Option<u32>,
    pub(crate) told: Told,
}

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) enum Verdict {
    Route,
    Refuse,
}

/// What the server does with a resume presented to one session.
pub(crate) fn judge(setting: HeldResumes, presented: Presented) -> Verdict {
    let both_settle =
        settles_a_crossing(presented.presenter) && settles_a_crossing(presented.contact);
    match (setting, presented.told) {
        (HeldResumes::Always, _) | (_, Told::Yes | Told::Unknown) => Verdict::Route,
        (HeldResumes::Vouched, Told::No) if both_settle => Verdict::Route,
        (HeldResumes::Vouched, Told::No) => Verdict::Refuse,
    }
}

/// Whether an end reporting `version` settles a crossing of two resumes itself.
fn settles_a_crossing(version: Option<u32>) -> bool {
    protocol_version_at_least(version, PEER_RESUME_SAFE_SINCE)
}

/// What the server does with a resume `session` presents to `target_cid`: it is refused only if
/// no session of the target is one it would be routed to. A server without the setting routes.
pub(crate) fn verdict<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    target_cid: u64,
) -> Verdict {
    let Some(switch) = session
        .account_manager
        .get_misc_settings()
        .held_resumes
        .clone()
    else {
        return Verdict::Route;
    };
    let Some(presenter_device) = session.session_key() else {
        return Verdict::Route;
    };
    let presenter = inner_state!(session.state_container).adjacent_protocol_version;
    let setting = switch.get();
    let routed = session
        .session_manager
        .told_to_hold(target_cid, presenter_device)
        .into_iter()
        .any(|(contact, told)| {
            let presented = Presented {
                presenter,
                contact,
                told,
            };
            judge(setting, presented) == Verdict::Route
        });
    if routed {
        Verdict::Route
    } else {
        Verdict::Refuse
    }
}

/// `session`'s resume with the session at `holder` was confirmed: that notice is spent.
pub(crate) fn settled<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    holder: SessionKey,
) {
    let Some(device) = session.session_key() else {
        return;
    };
    session.session_manager.hold_settled(holder, device);
}

impl<R: Ratchet> crate::proto::state_container::StateContainerInner<R> {
    /// This session was sent the park notice for `device`, over the route it made.
    pub(crate) fn told_to_hold(&mut self, device: SessionKey) {
        self.told_to_hold.tell(device);
    }

    pub(crate) fn was_told_to_hold(&self, device: SessionKey) -> Told {
        self.told_to_hold.told(device)
    }

    pub(crate) fn hold_settled(&mut self, device: SessionKey) {
        self.told_to_hold.settle(device);
    }
}

#[cfg(test)]
#[path = "held_resume_tests.rs"]
mod tests;
