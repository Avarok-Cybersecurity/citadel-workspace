//! What the agent's greeting says about VPN support (06 §6.1, "Versions"): the helper is
//! missing, speaks another version, or is ready. The agent's VpnSupport field is this, mapped.

use crate::wire::{Response, HELPER_PROTOCOL};

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum HelperStatus {
    /// No socket, or nothing answered on it: not installed, not approved, or not running.
    Missing,
    /// Both sides are installed but disagree: the one action is "Update VPN support".
    NeedsUpdate {
        helper: u16,
        agent: u16,
    },
    Ready,
}

/// The status a reply to our `Hello` means. A reply that is neither greeting is a helper that
/// cannot be talked to, which the person fixes the same way as a missing one.
pub fn judge(reply: &Response) -> HelperStatus {
    match reply {
        Response::Welcome { protocol } if *protocol == HELPER_PROTOCOL => HelperStatus::Ready,
        Response::Welcome { protocol } | Response::Update { helper: protocol } => {
            HelperStatus::NeedsUpdate {
                helper: *protocol,
                agent: HELPER_PROTOCOL,
            }
        }
        _ => HelperStatus::Missing,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::wire::Refusal;

    #[test]
    fn only_our_own_version_is_ready() {
        let ours = Response::Welcome {
            protocol: HELPER_PROTOCOL,
        };
        assert_eq!(judge(&ours), HelperStatus::Ready);
        let newer = HELPER_PROTOCOL + 1;
        let drifted = HelperStatus::NeedsUpdate {
            helper: newer,
            agent: HELPER_PROTOCOL,
        };
        assert_eq!(judge(&Response::Update { helper: newer }), drifted);
        assert_eq!(judge(&Response::Welcome { protocol: newer }), drifted);
        assert_eq!(
            judge(&Response::Refused(Refusal::NotGreeted)),
            HelperStatus::Missing
        );
    }
}
