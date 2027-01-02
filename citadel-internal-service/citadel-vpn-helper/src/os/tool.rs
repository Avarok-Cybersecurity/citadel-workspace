//! A system tool, run by absolute path: never looked up on PATH, never through a shell, with an
//! empty environment, and only if root owns it and nobody else can write it.

use std::io::{self, Write};
use std::os::unix::fs::MetadataExt;
use std::path::Path;
use std::process::{Command, Stdio};

#[derive(Clone, Debug)]
pub struct Tool(&'static str);

#[derive(Debug)]
pub struct Output {
    pub ok: bool,
    pub stdout: String,
    pub stderr: String,
}

/// Owned by root (or, under test, by this process's user), and not writable by group or others.
pub fn trusted(path: &Path) -> io::Result<()> {
    let meta = std::fs::metadata(path)?;
    let owner_ok = meta.uid() == 0 || meta.uid() == nix::unistd::geteuid().as_raw();
    if !owner_ok || meta.mode() & 0o022 != 0 {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            format!("{} is not root's alone", path.display()),
        ));
    }
    Ok(())
}

impl Tool {
    /// The first of `candidates` that exists, checked.
    pub fn find(candidates: &[&'static str]) -> io::Result<Tool> {
        let path = candidates
            .iter()
            .find(|c| Path::new(c).exists())
            .ok_or_else(|| {
                io::Error::new(io::ErrorKind::NotFound, format!("none of {candidates:?}"))
            })?;
        trusted(Path::new(path))?;
        Ok(Tool(path))
    }

    pub fn path(&self) -> &'static Path {
        Path::new(self.0)
    }

    pub fn run(&self, args: &[&str], stdin: Option<&str>) -> io::Result<Output> {
        let mut child = Command::new(self.0)
            .args(args)
            .env_clear()
            .env("LC_ALL", "C")
            .stdin(if stdin.is_some() {
                Stdio::piped()
            } else {
                Stdio::null()
            })
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| crate::ports::did_not_run(self.0, e.kind()))?;
        if let Some(text) = stdin {
            child
                .stdin
                .take()
                .ok_or_else(|| io::Error::other("no stdin"))?
                .write_all(text.as_bytes())?;
        }
        let out = child.wait_with_output()?;
        Ok(Output {
            ok: out.status.success(),
            stdout: String::from_utf8_lossy(&out.stdout).into_owned(),
            stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
        })
    }

    /// Runs and requires success.
    pub fn ok(&self, args: &[&str], stdin: Option<&str>) -> io::Result<Output> {
        self.or_absent(args, stdin, &[])
    }

    /// Runs and accepts a failure whose message names one of `absent`: for undo, where the thing
    /// being removed may already be gone.
    pub fn or_absent(
        &self,
        args: &[&str],
        stdin: Option<&str>,
        absent: &[&str],
    ) -> io::Result<Output> {
        self.or_accept(args, stdin, |text| absent.iter().any(|a| text.contains(a)))
    }

    /// Runs and accepts a failure only when `accept` judges its output (stderr, then stdout) to
    /// mean the thing being removed is already gone.
    pub fn or_accept(
        &self,
        args: &[&str],
        stdin: Option<&str>,
        accept: impl Fn(&str) -> bool,
    ) -> io::Result<Output> {
        let out = self.run(args, stdin)?;
        if out.ok || accept(&format!("{}{}", out.stderr, out.stdout)) {
            return Ok(out);
        }
        Err(io::Error::other(format!(
            "{} {} failed: {}",
            self.0,
            args.first().copied().unwrap_or(""),
            out.stderr.trim()
        )))
    }
}

#[cfg(test)]
mod tests {
    use super::Tool;
    use crate::core::route::{macos_device_gone, Route};

    /// A real failing process, through the same run-and-judge path the undo takes.
    fn fails_with(message: &str) -> std::io::Result<super::Output> {
        let route = Route::Tunnel {
            net: citadel_vpn::IpNet::new("198.51.100.0".parse().unwrap(), 24).unwrap(),
            dev: "utun4".into(),
        };
        let script = format!("printf '%s\\n' '{message}' >&2; exit 1");
        Tool::find(&["/bin/sh"])
            .unwrap()
            .or_accept(&["-c", &script], None, |text| {
                macos_device_gone(&route, text)
            })
    }

    #[test]
    fn a_tool_that_cannot_start_is_told_from_one_that_refused() {
        let missing = Tool("/nonexistent/citadel-vpn-helper-tool").run(&[], None);
        assert!(crate::ports::is_did_not_run(&missing.unwrap_err()));
        let refused = fails_with("route: writing to routing socket: File exists");
        assert!(!crate::ports::is_did_not_run(&refused.unwrap_err()));
    }

    #[test]
    fn a_failure_is_accepted_only_when_the_judge_says_so() {
        assert!(fails_with("route: bad address: utun4").is_ok());
        let err = fails_with("route: bad address: utun42").unwrap_err();
        assert!(err.to_string().contains("bad address: utun42"), "{err}");
        assert!(fails_with("route: writing to routing socket: File exists").is_err());
    }
}
