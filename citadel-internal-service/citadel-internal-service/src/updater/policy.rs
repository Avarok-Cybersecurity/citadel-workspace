//! When a verified update is installed (pure).
//!
//! Installing restarts the agent, so every window reconnects. That happens when the user asks for
//! it, having been told, or automatically while the member is away: every connection that reports
//! its windows' activity (`UpdateSetActivity`) has been untouched for `QUIET_FOR_MS`, and none has
//! a call, a transfer or unsaved work open.
//!
//! An automatic install never signs anyone out. The agent keeps its sessions in memory only, and
//! after a restart a connected page hands them back (kernel/handover). So with accounts signed in
//! it installs only while a page is connected to do that, and otherwise waits for one: a page's
//! reports reconsider the install (kernel/requests/update.rs). A page is a connection that reports
//! its windows: only the page's leader window sends `UpdateSetActivity` (tell-agent-activity.ts);
//! the menu-bar app's notice stream never does. With nobody signed in there is nothing to lose.

use super::io::WindowActivity;

/// How long every window must have gone untouched before an automatic install.
pub const QUIET_FOR_MS: u64 = 15 * 60 * 1000;
/// Windows report every half minute; a browser throttles a hidden one's timers to one a minute.
/// A report older than this is a window that can no longer vouch for its member, so it holds
/// the install back rather than being taken as quiet.
pub const REPORT_STALE_AFTER_SECS: u64 = 3 * 60;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Trigger {
    /// "Restart to update", from a window or the menu bar.
    UserAsked,
    /// A check finished, a window reported, or the idle re-check came round.
    Idle,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Decision {
    Install,
    Wait(&'static str),
}

pub struct Situation {
    pub trigger: Trigger,
    /// A release is downloaded, verified and installable from here.
    pub ready: bool,
    /// What every open connection that reports its windows last said.
    pub windows: Vec<WindowActivity>,
    /// Seconds since the Unix epoch.
    pub now: u64,
    /// "Automatically install updates while you are away".
    pub auto_install: bool,
    /// Installing this version failed before; only the user may try it again.
    pub failed_before: bool,
    /// Accounts the agent holds signed in, which a restart drops until a page hands them back.
    pub sessions_held: usize,
}

/// Why an automatic install waits with accounts signed in and no page to sign them back in.
pub const NO_PAGE_TO_HAND_BACK: &str =
    "accounts are signed in and no page is open to sign them back in after the restart";

pub fn decide(s: &Situation) -> Decision {
    if !s.ready {
        return Decision::Wait("no update is ready to install");
    }
    match s.trigger {
        Trigger::UserAsked => Decision::Install,
        Trigger::Idle if !s.auto_install => Decision::Wait("automatic installs are off"),
        Trigger::Idle if s.failed_before => Decision::Wait("installing this version failed before"),
        Trigger::Idle => match away(&s.windows, s.now) {
            Some(why) => Decision::Wait(why),
            None if s.sessions_held > 0 && s.windows.is_empty() => {
                Decision::Wait(NO_PAGE_TO_HAND_BACK)
            }
            None => Decision::Install,
        },
    }
}

/// Why the member is not away, judged from every reporting window; `None` when they are.
pub fn away(windows: &[WindowActivity], now: u64) -> Option<&'static str> {
    let now_ms = now.saturating_mul(1000);
    if windows.iter().any(|w| w.busy) {
        return Some("a window has a call, a transfer or unsaved work open");
    }
    if windows
        .iter()
        .any(|w| now.saturating_sub(w.reported_at) > REPORT_STALE_AFTER_SECS)
    {
        return Some("a window has stopped saying whether it is in use");
    }
    if windows
        .iter()
        .any(|w| now_ms.saturating_sub(w.idle_since_ms) < QUIET_FOR_MS)
    {
        return Some("a window was used recently");
    }
    None
}

#[cfg(test)]
#[path = "policy_tests.rs"]
mod tests;
