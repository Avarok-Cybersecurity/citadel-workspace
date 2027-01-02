//! Linux's approval of one person (06 §6.2): the helper's `authorize-user`, run through pkexec,
//! which shows the system's own password prompt. An administrator grants it there or nobody does:
//! the agent cannot write the callers file, and the helper adds only the user pkexec names.

use std::io::ErrorKind;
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
/// What pkexec says, with the exit status of a refusal, where no program shows the prompt.
const NO_PROMPT: &str = "No authentication agent found";

#[derive(Debug, PartialEq, Eq)]
pub enum Asked {
    /// This person is in the callers file.
    Allowed,
    /// The prompt was closed without an answer. The callers file is as it was, as for the next two.
    Closed,
    /// No administrator's password was given, or this session may not ask for one.
    Refused,
    /// This computer has nothing to ask for a password with.
    CannotAsk,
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
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .output();
    match ran {
        Ok(ran) => said(ran.status, &String::from_utf8_lossy(&ran.stderr)),
        Err(why) if why.kind() == ErrorKind::NotFound => Asked::CannotAsk,
        Err(why) => Asked::Failed(format!("{}: {why}", pkexec.display())),
    }
}

fn said(ended: ExitStatus, words: &str) -> Asked {
    match ended.code() {
        Some(0) => Asked::Allowed,
        Some(PROMPT_CLOSED) => Asked::Closed,
        Some(REFUSED) if words.contains(NO_PROMPT) => Asked::CannotAsk,
        Some(REFUSED) => Asked::Refused,
        _ => Asked::Failed(format!("{ended}: {}", words.trim())),
    }
}

#[cfg(test)]
#[path = "approval_tests.rs"]
mod tests;
