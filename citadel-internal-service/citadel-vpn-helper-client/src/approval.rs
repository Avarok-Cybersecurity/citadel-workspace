//! Linux's approval of one person (06 §6.2): the helper's `authorize-user`, run through pkexec,
//! which shows the system's own password prompt. An administrator grants it there or nobody does:
//! the agent cannot write the callers file, and the helper adds only the user pkexec names.

use std::path::Path;
use std::process::{Command, ExitStatus, Stdio};

/// Where the package puts them.
#[cfg(target_os = "linux")]
const PKEXEC: &str = "/usr/bin/pkexec";
#[cfg(target_os = "linux")]
const HELPER: &str = "/usr/libexec/citadel-agent/citadel-vpn-helper";

/// pkexec(1): the prompt was closed, and permission was refused or could not be asked for.
const PROMPT_CLOSED: i32 = 126;
const REFUSED: i32 = 127;

#[derive(Debug, PartialEq, Eq)]
pub enum Asked {
    /// This person is in the callers file.
    Allowed,
    /// The prompt was refused, closed, or could not be shown. The callers file is as it was.
    NotAllowed,
    Failed(String),
}

/// Asks for the person running this agent, and waits for as long as the prompt is open. For a
/// helper that said `NotAuthorised`: no other answer is one an approval changes.
#[cfg(target_os = "linux")]
pub fn ask() -> Asked {
    ask_with(Path::new(PKEXEC), Path::new(HELPER))
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn ask_with(pkexec: &Path, helper: &Path) -> Asked {
    // The prompt is the desktop's. Without one pkexec would ask on a terminal nobody may be at.
    let ran = Command::new(pkexec)
        .arg("--disable-internal-agent")
        .arg(helper)
        .args(["authorize-user", "--uid"])
        .arg(nix::unistd::getuid().to_string())
        .env_clear()
        .stdin(Stdio::null())
        .status();
    match ran {
        Ok(ended) => said(ended),
        Err(why) => Asked::Failed(format!("{}: {why}", pkexec.display())),
    }
}

fn said(ended: ExitStatus) -> Asked {
    match ended.code() {
        Some(0) => Asked::Allowed,
        Some(PROMPT_CLOSED | REFUSED) => Asked::NotAllowed,
        _ => Asked::Failed(ended.to_string()),
    }
}

#[cfg(test)]
#[path = "approval_tests.rs"]
mod tests;
