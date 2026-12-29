//! `citadel-agent --turn-vpn-off`: a person turns the VPN off without the page and without a
//! running agent. The agent's own program asks the helper, which takes a stop from it at any time,
//! also while an agent that hangs is connected. No root and no password: the helper takes it from
//! the person who turned the VPN on.

use std::path::Path;
use std::time::Duration;

use citadel_vpn_helper_client::{
    keep_off, status, HelperClient, HelperError, HelperStatus, Refusal, Stuck,
};

/// Longer than one restore, and than another request that is being carried out.
const WITHIN: Duration = Duration::from_secs(30);

const OFF: &str = "The VPN is off. Your traffic leaves without the VPN.";
const ON: &str =
    "The VPN may be turned on again. It is not on yet. If this computer's agent turns it \
                  on from a start-up file, it starts at the agent's next start or sign-in. \
                  Otherwise, turn it on in Citadel.";
const UNREAD: &str =
    "Its saved state could not be read, so network settings it had changed may be \
                      left. If pages do not load, restart this computer.";

const BLOCKED: &str = "Citadel stopped while the VPN was on. Open Citadel Agent to bring the VPN \
                       back, or search your apps for \"Turn off Citadel VPN\".";
const NOT_BLOCKED: &str = "No block was found that no agent speaks for.";

const NOT_SAVED: &str =
    "It could not be saved that you turned it off; the disk may be full. After a restart of this \
     computer the VPN may turn on again. Free some space, then run this command again.";
const NOT_CHECKED: &str =
    "Whether it stays off after a restart of this computer could not be checked. Run this command \
     again to check.";

/// Turns it off. What to tell the person, and as an error if it is not off.
pub fn turn_off() -> Result<String, String> {
    match citadel_vpn_helper_client::socket_path() {
        Some(socket) => turn_off_at(socket),
        None => Err("There is no VPN support on this system.".into()),
    }
}

/// Allows it on again, for `citadel-agent --turn-vpn-on`: forgets that a person turned it off
/// outside the agent, and starts nothing.
pub fn allow_on() -> Result<String, String> {
    let socket = citadel_vpn_helper_client::socket_path()
        .ok_or("There is no VPN support on this system.")?;
    citadel_vpn_helper_client::allow_on(socket, WITHIN)
        .map(|()| ON.to_owned())
        .map_err(|why| {
            log::warn!(target: "citadel", "[VPN] allowing it on again failed: {why:?}");
            "Nothing was changed: VPN support did not answer this account.".into()
        })
}

/// The notice for a computer that is blocked while no agent runs, for `citadel-agent
/// --vpn-blocks`; an error when there is nothing to say.
pub fn blocks_alone() -> Result<String, String> {
    let socket = citadel_vpn_helper_client::socket_path().ok_or(NOT_BLOCKED)?;
    alone(status(socket, WITHIN))
}

/// A helper that is busy has an agent, which says it itself.
fn alone(status: HelperStatus) -> Result<String, String> {
    match status {
        HelperStatus::Ready { blocking: true, .. } => Ok(BLOCKED.into()),
        _ => Err(NOT_BLOCKED.into()),
    }
}

fn turn_off_at(socket: &Path) -> Result<String, String> {
    let before = status(socket, WITHIN);
    let told = said(before, HelperClient::stop_any_version(socket, WITHIN))?;
    let kept = keep_off(socket, WITHIN);
    if let Err(why) = &kept {
        log::warn!(target: "citadel", "[VPN] whether the turn-off is saved is not known: {why:?}");
    }
    Ok(match unsaved(&kept) {
        Some(more) => format!("{told}\n{more}"),
        None => told,
    })
}

/// What to add when a restart of the computer may turn it on again.
fn unsaved(kept: &Result<bool, HelperError>) -> Option<&'static str> {
    match kept {
        Ok(true) => None,
        Ok(false) => Some(NOT_SAVED),
        Err(_) => Some(NOT_CHECKED),
    }
}

fn said(before: HelperStatus, stopped: Result<(), HelperError>) -> Result<String, String> {
    let unread = HelperStatus::RecoveryFailed { at: Stuck::Journal };
    match stopped {
        Ok(()) if before == unread => Ok(format!("{OFF}\n{UNREAD}")),
        Ok(()) => Ok(OFF.into()),
        Err(HelperError::Refused(Refusal::NotAuthorised)) => Err(format!(
            "The VPN was not turned off: this account may not use the VPN on this computer.{}",
            administrator()
        )),
        Err(HelperError::Refused(Refusal::AnotherPersons)) => Err(format!(
            "The VPN was not turned off: another account on this computer turned it on, and that \
             account can turn it off.{}",
            administrator()
        )),
        Err(HelperError::Refused(Refusal::NotTheAgent)) => Err(format!(
            "The VPN was not turned off: this is not the Citadel agent that was installed on this \
             computer.{}",
            administrator()
        )),
        Err(HelperError::RecoveryFailed { .. }) => Err(
            "The VPN was turned off, but some network settings could not be put back. Restart this \
             computer."
                .into(),
        ),
        Err(_) => Err(format!(
            "The VPN was not turned off: VPN support did not answer. Anything it \
             blocks stays blocked, also after a restart of this computer. Restart it, then run this \
             command again.{}",
            administrator()
        )),
    }
}

/// What an administrator runs instead, where a person can.
fn administrator() -> String {
    match cfg!(target_os = "linux") {
        true => format!(" An administrator can, with:\n  {LINUX_ADMINISTRATOR}"),
        false => String::new(),
    }
}

/// The helper's own command, with the folder its unit names.
const LINUX_ADMINISTRATOR: &str = "sudo /usr/libexec/citadel-agent/citadel-vpn-helper stop \
                                   --journal-dir /var/lib/citadel-vpn-helper";

#[cfg(test)]
mod tests {
    use super::*;

    const READY: HelperStatus = HelperStatus::Ready {
        blocking: false,
        ended: None,
    };

    #[test]
    fn it_says_where_traffic_goes_and_what_could_not_be_read() {
        assert_eq!(said(READY, Ok(())), Ok(OFF.into()));
        assert_eq!(said(HelperStatus::Busy, Ok(())), Ok(OFF.into()));
        let unread = HelperStatus::RecoveryFailed { at: Stuck::Journal };
        let told = said(unread, Ok(())).unwrap();
        assert!(told.starts_with(OFF) && told.contains("could not be read"));
    }

    #[test]
    fn nothing_that_failed_says_it_is_off() {
        let gone = || HelperError::Unreachable(std::io::ErrorKind::NotFound.into());
        let failed = [
            HelperError::Refused(Refusal::NotAuthorised),
            HelperError::Refused(Refusal::NotTheAgent),
            HelperError::Refused(Refusal::AnotherPersons),
            HelperError::Refused(Refusal::Busy),
            gone(),
        ];
        for why in failed {
            let told = said(READY, Err(why)).unwrap_err();
            assert!(told.starts_with("The VPN was not turned off"), "{told}");
        }
        assert!(said(READY, Err(gone())).unwrap_err().contains("restart"));
        let at = Stuck::Route;
        let partly = said(READY, Err(HelperError::RecoveryFailed { at })).unwrap_err();
        assert!(partly.contains("could not be put back"), "{partly}");
    }

    #[test]
    fn a_block_is_said_only_when_no_agent_is_there_to_say_it() {
        let blocked = HelperStatus::Ready {
            blocking: true,
            ended: None,
        };
        let told = alone(blocked).unwrap();
        let desktop = include_str!("../../../../../packaging/linux/citadel-vpn-off.desktop");
        let name = desktop.lines().find_map(|l| l.strip_prefix("Name="));
        assert!(told.contains(name.unwrap()), "{told}");
        for quiet in [READY, HelperStatus::Busy, HelperStatus::Missing] {
            assert!(alone(quiet).is_err());
        }
    }

    #[test]
    fn it_says_when_a_restart_may_turn_it_on_again() {
        assert_eq!(unsaved(&Ok(true)), None);
        assert_eq!(unsaved(&Ok(false)), Some(NOT_SAVED));
        let other_version = HelperError::Unreachable(std::io::ErrorKind::UnexpectedEof.into());
        for unknown in [other_version, HelperError::Refused(Refusal::StillOn)] {
            assert_eq!(unsaved(&Err(unknown)), Some(NOT_CHECKED));
        }
    }

    #[test]
    fn an_absent_helper_is_not_a_success() {
        assert!(turn_off_at(Path::new("/nonexistent/helper.sock")).is_err());
    }

    #[test]
    fn an_administrators_command_names_what_the_unit_runs() {
        let unit = include_str!("../../../../../packaging/linux/citadel-vpn-helper.service");
        let words: Vec<&str> = LINUX_ADMINISTRATOR.split_whitespace().collect();
        let [_, helper, _, flag, dir] = words[..] else {
            panic!("{words:?}");
        };
        assert!(unit.contains(&format!("ExecStart={helper} serve ")));
        assert!(unit.contains(&format!("{flag} {dir} ")));
    }
}
