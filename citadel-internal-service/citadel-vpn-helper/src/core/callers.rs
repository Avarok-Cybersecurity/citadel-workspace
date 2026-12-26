//! Who may call the helper (06 §6.1, 13.6): read from a root-owned file written at install, never
//! from the caller. CI writes one naming its own build; there is no test path in the helper.
//!
//! ```text
//! # Linux: the users an administrator authorised (polkit), and the agent they must be running:
//! # the installed file and the group it is set-group-id to (.deb), or the SHA3-256 of its
//! # executable (AppImage, whose path moves).
//! linux_user=1000
//! linux_agent_path=/usr/bin/citadel-agent
//! linux_agent_group=citadel-vpn-agent
//! linux_agent_sha3_256=<64 hex digits>
//! # macOS: a code-signing requirement the caller must satisfy, checked on its audit token.
//! macos_requirement=anchor apple generic and identifier "..." and certificate leaf[subject.OU] = "..."
//! ```

use std::path::PathBuf;

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Callers {
    pub users: Vec<u32>,
    pub agent_paths: Vec<PathBuf>,
    /// What an agent named by path must have been running as when it connected.
    pub agent_group: Option<String>,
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

/// A Linux executable's path by Linux rules on every host (the file is parsed wherever the tests
/// run): absolute, no NUL, and in the one spelling `/proc/<pid>/exe` reports, with no empty, `.`
/// or `..` component, so a path that could never match is refused rather than kept.
fn linux_exe_path(value: &str) -> Option<PathBuf> {
    let rest = value.strip_prefix('/')?;
    let normal = !value.contains('\0')
        && rest
            .split('/')
            .all(|c| !c.is_empty() && c != "." && c != "..");
    normal.then(|| PathBuf::from(value))
}

fn group_name(value: &str) -> bool {
    !value.is_empty()
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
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
            "linux_agent_path" => c.agent_paths.push(linux_exe_path(value).ok_or_else(bad)?),
            "linux_agent_group" if group_name(value) && c.agent_group.is_none() => {
                c.agent_group = Some(value.to_owned())
            }
            "linux_agent_sha3_256" => c.agent_digests.push(hex32(value).ok_or_else(bad)?),
            "macos_requirement" if !value.is_empty() && c.requirement.is_none() => {
                c.requirement = Some(value.to_owned())
            }
            _ => return Err(bad()),
        }
    }
    if c.agent_paths.is_empty() != c.agent_group.is_none() {
        return Err("linux_agent_path and linux_agent_group go together".into());
    }
    Ok(c)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_drifted_file_is_refused() {
        for bad in [
            "linux_user=root",
            "linux_agent_path=relative/agent\nlinux_agent_group=g",
            "linux_agent_path=/usr/bin/citadel-agent",
            "linux_agent_group=citadel-vpn-agent",
            "linux_agent_path=/a\nlinux_agent_group=a:b",
            "linux_agent_path=/a\nlinux_agent_group=a\nlinux_agent_group=b",
            "linux_agent_sha3_256=abcd",
            "allow_all=1",
            "no equals sign",
            "macos_requirement=a\nmacos_requirement=b",
        ] {
            assert!(parse(bad).is_err(), "{bad}");
        }
        assert_eq!(parse("").unwrap(), Callers::default());
    }

    /// The file is judged the same on every host: a Linux path by Linux rules, whatever the
    /// host's own `Path` thinks of it.
    #[test]
    fn a_linux_path_is_judged_by_linux_rules_on_every_host() {
        let with = |path: &str| parse(&format!("linux_agent_path={path}\nlinux_agent_group=g"));
        assert_eq!(
            with("/usr/bin/citadel-agent").unwrap().agent_paths,
            vec![PathBuf::from("/usr/bin/citadel-agent")]
        );
        for bad in [
            "C:\\agent.exe",
            "\\\\server\\agent",
            "/usr/../tmp/agent",
            "/usr/./bin/agent",
            "/usr//bin/agent",
            "/usr/bin/",
            "/",
            "/usr/bin/a\0b",
        ] {
            assert!(with(bad).is_err(), "{bad}");
        }
    }
}
