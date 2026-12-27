//! What the agent's greeting says about VPN support (06 §6.1, "Versions"): the helper is
//! missing, speaks another version, cannot finish putting the machine back, or is ready. The agent's VpnSupport field is this, mapped.

use crate::wire::{Ended, Refusal, Response, Stuck, HELPER_PROTOCOL};

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum HelperStatus {
    /// No socket, or nothing answered on it: not installed, not approved, or not running.
    Missing,
    /// Both sides are installed but disagree: the one action is "Update VPN support".
    NeedsUpdate { helper: u16, agent: u16 },
    /// The helper runs and answers, but another connection of the agent holds it (one agent at a
    /// time): installed and running, not missing.
    Busy,
    /// The helper runs but could not finish putting the machine back; it keeps trying, and
    /// applies nothing new meanwhile.
    RecoveryFailed { at: Stuck },
    /// It runs and answers no one but the agent the Linux package installed, which this is not.
    NotTheAgent,
    /// It runs, and an administrator has not allowed this person.
    NotAuthorised,
    /// Ready, whether a hold is in force with the seconds it has left, and an end the person was not
    /// told of.
    Ready {
        hold_left_secs: Option<u32>,
        ended: Option<Ended>,
    },
}

/// The status a reply to our `Hello` means. A reply that is neither greeting is a helper that
/// cannot be talked to, which the person fixes the same way as a missing one.
pub fn judge(reply: &Response) -> HelperStatus {
    match reply {
        Response::Welcome {
            protocol,
            hold_left_secs,
            ended,
        } if *protocol == HELPER_PROTOCOL => HelperStatus::Ready {
            hold_left_secs: *hold_left_secs,
            ended: *ended,
        },
        Response::Welcome { protocol, .. } | Response::Update { helper: protocol } => {
            HelperStatus::NeedsUpdate {
                helper: *protocol,
                agent: HELPER_PROTOCOL,
            }
        }
        Response::RecoveryFailed { at } => HelperStatus::RecoveryFailed { at: *at },
        Response::Refused(Refusal::NotTheAgent) => HelperStatus::NotTheAgent,
        Response::Refused(Refusal::NotAuthorised) => HelperStatus::NotAuthorised,
        _ => HelperStatus::Missing,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_our_own_version_is_ready() {
        for hold_left_secs in [None, Some(120)] {
            let ours = Response::Welcome {
                protocol: HELPER_PROTOCOL,
                hold_left_secs,
                ended: None,
            };
            let ready = HelperStatus::Ready {
                hold_left_secs,
                ended: None,
            };
            assert_eq!(judge(&ours), ready);
        }
        let newer = HELPER_PROTOCOL + 1;
        let drifted = HelperStatus::NeedsUpdate {
            helper: newer,
            agent: HELPER_PROTOCOL,
        };
        assert_eq!(judge(&Response::Update { helper: newer }), drifted);
        let newer_welcome = Response::Welcome {
            protocol: newer,
            hold_left_secs: None,
            ended: None,
        };
        assert_eq!(judge(&newer_welcome), drifted);
        assert_eq!(
            judge(&Response::Refused(Refusal::NotGreeted)),
            HelperStatus::Missing
        );
        for at in [
            Stuck::Route,
            Stuck::Dns,
            Stuck::Rules,
            Stuck::Journal,
            Stuck::Tool,
        ] {
            assert_eq!(
                judge(&Response::RecoveryFailed { at }),
                HelperStatus::RecoveryFailed { at }
            );
        }
        assert_eq!(
            judge(&Response::Refused(Refusal::RecoveryFailed {
                at: Stuck::Rules
            })),
            HelperStatus::Missing,
            "a refusal is never a greeting"
        );
    }
}
