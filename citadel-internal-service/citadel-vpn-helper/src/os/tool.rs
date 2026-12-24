//! A system tool, run by absolute path: never looked up on PATH, never through a shell, with an
//! empty environment, and only if root owns it and nobody else can write it.

use std::io::{self, Write};
use std::os::unix::fs::MetadataExt;
use std::path::Path;
use std::process::{Command, Stdio};

#[derive(Clone, Debug)]
pub struct Tool(&'static str);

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
            .spawn()?;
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
        let out = self.run(args, stdin)?;
        let text = format!("{}{}", out.stderr, out.stdout);
        if out.ok || absent.iter().any(|a| text.contains(a)) {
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
