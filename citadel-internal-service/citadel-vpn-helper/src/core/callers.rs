//! Who may call the helper (06 §6.1, 13.6): read from a root-owned file written at install, never
//! from the caller. CI writes one naming its own build; there is no test path in the helper.
//!
//! ```text
//! # Linux: the users an administrator authorised (polkit), and the agent they must be running,
//! # by installed path (.deb) or by the SHA3-256 of its executable (AppImage, whose path moves).
//! linux_user=1000
//! linux_agent_path=/usr/bin/citadel-agent
//! linux_agent_sha3_256=<64 hex digits>
//! # macOS: a code-signing requirement the caller must satisfy, checked on its audit token.
//! macos_requirement=anchor apple generic and identifier "..." and certificate leaf[subject.OU] = "..."
//! ```

use sha3::{Digest, Sha3_256};
use std::path::{Path, PathBuf};

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Callers {
    pub users: Vec<u32>,
    pub agent_paths: Vec<PathBuf>,
    pub agent_digests: Vec<[u8; 32]>,
    pub requirement: Option<String>,
}

fn hex32(s: &str) -> Option<[u8; 32]> {
    if s.len() != 64 {
        return None;
    }
    let mut out = [0u8; 32];
    for (i, byte) in out.iter_mut().enumerate() {
        *byte = u8::from_str_radix(s.get(2 * i..2 * i + 2)?, 16).ok()?;
    }
    Some(out)
}

/// Every line is a known key or a comment: an unknown key is an install that drifted, refused.
pub fn parse(text: &str) -> Result<Callers, String> {
    let mut c = Callers::default();
    for (n, line) in text.lines().enumerate().map(|(n, l)| (n + 1, l.trim())) {
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let (key, value) = line
            .split_once('=')
            .ok_or_else(|| format!("line {n}: no `=`"))?;
        let bad = || format!("line {n}: bad {key}");
        match key {
            "linux_user" => c.users.push(value.parse().map_err(|_| bad())?),
            "linux_agent_path" if Path::new(value).is_absolute() => {
                c.agent_paths.push(PathBuf::from(value))
            }
            "linux_agent_sha3_256" => c.agent_digests.push(hex32(value).ok_or_else(bad)?),
            "macos_requirement" if !value.is_empty() && c.requirement.is_none() => {
                c.requirement = Some(value.to_owned())
            }
            _ => return Err(bad()),
        }
    }
    Ok(c)
}

pub fn digest(bytes: &[u8]) -> [u8; 32] {
    Sha3_256::digest(bytes).into()
}

/// A Linux caller: an authorised user running the installed agent. `exe_digest` is computed only
/// when a digest rule exists (the caller passes a closure, so the file is read at most once).
pub fn admits_linux(
    callers: &Callers,
    uid: u32,
    exe: &Path,
    exe_digest: impl FnOnce() -> Option<[u8; 32]>,
) -> bool {
    if !callers.users.contains(&uid) {
        return false;
    }
    if callers.agent_paths.iter().any(|p| p == exe) {
        return true;
    }
    !callers.agent_digests.is_empty()
        && exe_digest().is_some_and(|d| callers.agent_digests.contains(&d))
}

#[cfg(test)]
mod tests {
    use super::*;

    const FILE: &str = "# install\nlinux_user=1000\nlinux_agent_path=/usr/bin/citadel-agent\n";

    #[test]
    fn only_a_listed_user_running_a_listed_agent_is_admitted() {
        let c = parse(FILE).unwrap();
        let agent = Path::new("/usr/bin/citadel-agent");
        assert!(admits_linux(&c, 1000, agent, || None));
        assert!(!admits_linux(&c, 1001, agent, || None), "another user");
        assert!(!admits_linux(
            &c,
            1000,
            Path::new("/tmp/citadel-agent"),
            || None
        ));
        assert!(
            !admits_linux(
                &c,
                1000,
                Path::new("/usr/bin/citadel-agent (deleted)"),
                || None
            ),
            "a replaced binary is not the installed one"
        );
    }

    #[test]
    fn a_digest_rule_admits_the_same_bytes_anywhere() {
        let d = digest(b"agent");
        let hex: String = d.iter().map(|b| format!("{b:02x}")).collect();
        let c = parse(&format!("linux_user=1000\nlinux_agent_sha3_256={hex}\n")).unwrap();
        let moving = Path::new("/tmp/.mount_x/usr/bin/citadel-agent");
        assert!(admits_linux(&c, 1000, moving, || Some(digest(b"agent"))));
        assert!(!admits_linux(&c, 1000, moving, || Some(digest(b"other"))));
        assert!(!admits_linux(&c, 1000, moving, || None));
    }

    #[test]
    fn a_drifted_file_is_refused() {
        for bad in [
            "linux_user=root",
            "linux_agent_path=relative/agent",
            "linux_agent_sha3_256=abcd",
            "allow_all=1",
            "no equals sign",
            "macos_requirement=a\nmacos_requirement=b",
        ] {
            assert!(parse(bad).is_err(), "{bad}");
        }
        assert_eq!(parse("").unwrap(), Callers::default());
        assert!(!admits_linux(
            &Callers::default(),
            0,
            Path::new("/x"),
            || None
        ));
    }
}
