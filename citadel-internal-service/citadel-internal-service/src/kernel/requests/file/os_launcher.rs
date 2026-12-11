//! Handing a file to the operating system: open it with its default application, or show it
//! in the system file manager. The only place the agent starts another program for a file.
//!
//! A port (SBIO): the service is given its launcher when it is constructed, so the decision of
//! what may be opened (received_action.rs) is tested against a recording fake, and no test
//! starts a real application.
//!
//! Every launch is one program with an argument vector, never a shell string, and the path is
//! absolute (checked here), so it starts with `/` or a drive letter and cannot be read as an
//! option.

use std::path::Path;
use std::sync::Arc;

pub trait OsLauncher: Send + Sync {
    /// Opens `path` with the system's default application for it.
    fn open(&self, path: &Path) -> Result<(), String>;
    /// Shows `path` in the system file manager.
    fn reveal(&self, path: &Path) -> Result<(), String>;
}

/// The launcher the shipped agent uses: `open`/`open -R` on macOS, `xdg-open` on Linux and
/// other Unixes, `ShellExecuteW`/`explorer.exe /select,` on Windows.
#[derive(Debug, Clone, Copy)]
pub struct SystemLauncher;

impl SystemLauncher {
    pub fn shared() -> Arc<dyn OsLauncher> {
        Arc::new(SystemLauncher)
    }
}

/// How long a launcher program is given to say it failed. One still running after this has
/// handed the file over (some `xdg-open` handlers stay in the foreground); it is reaped in the
/// background.
#[cfg(unix)]
const LAUNCH_VERDICT_WITHIN: std::time::Duration = std::time::Duration::from_secs(5);

fn absolute(path: &Path) -> Result<&Path, String> {
    if path.is_absolute() {
        Ok(path)
    } else {
        Err(format!("{} is not an absolute path", path.display()))
    }
}

/// Runs `program` with `args`, and waits up to `LAUNCH_VERDICT_WITHIN` for a failure.
#[cfg(unix)]
fn run(program: &str, args: &[&std::ffi::OsStr]) -> Result<(), String> {
    use std::process::{Command, Stdio};
    let mut child = Command::new(program)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("{program} did not start: {e}"))?;
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let _ = tx.send(child.wait());
    });
    match rx.recv_timeout(LAUNCH_VERDICT_WITHIN) {
        Ok(Ok(status)) if status.success() => Ok(()),
        Ok(Ok(status)) => Err(format!("{program} exited with {status}")),
        Ok(Err(e)) => Err(format!("{program} could not be waited on: {e}")),
        Err(_) => Ok(()),
    }
}

#[cfg(target_os = "macos")]
impl OsLauncher for SystemLauncher {
    fn open(&self, path: &Path) -> Result<(), String> {
        run("/usr/bin/open", &[absolute(path)?.as_os_str()])
    }
    fn reveal(&self, path: &Path) -> Result<(), String> {
        run(
            "/usr/bin/open",
            &["-R".as_ref(), absolute(path)?.as_os_str()],
        )
    }
}

#[cfg(all(unix, not(target_os = "macos")))]
impl OsLauncher for SystemLauncher {
    fn open(&self, path: &Path) -> Result<(), String> {
        run("xdg-open", &[absolute(path)?.as_os_str()])
    }
    fn reveal(&self, path: &Path) -> Result<(), String> {
        let folder = absolute(path)?
            .parent()
            .ok_or_else(|| format!("{} has no folder", path.display()))?;
        run("xdg-open", &[folder.as_os_str()])
    }
}

#[cfg(windows)]
impl OsLauncher for SystemLauncher {
    fn open(&self, path: &Path) -> Result<(), String> {
        use std::os::windows::ffi::OsStrExt;
        use windows_sys::Win32::UI::Shell::ShellExecuteW;
        use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
        let wide = |s: &std::ffi::OsStr| s.encode_wide().chain(Some(0)).collect::<Vec<u16>>();
        let file = wide(absolute(path)?.as_os_str());
        let verb = wide("open".as_ref());
        // SAFETY: both strings are NUL-terminated UTF-16 that outlive the call; the window,
        // parameters and directory are null, which ShellExecuteW accepts.
        let result = unsafe {
            ShellExecuteW(
                std::ptr::null_mut(),
                verb.as_ptr(),
                file.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                SW_SHOWNORMAL,
            )
        };
        // Documented: a value above 32 is success, anything else an error code.
        if result as usize > 32 {
            Ok(())
        } else {
            Err(format!("ShellExecuteW returned {}", result as usize))
        }
    }
    fn reveal(&self, path: &Path) -> Result<(), String> {
        let mut select = std::ffi::OsString::from("/select,");
        select.push(absolute(path)?.as_os_str());
        // explorer.exe exits non-zero even when it shows the folder, so only a failure to start
        // is an error.
        std::process::Command::new("explorer.exe")
            .arg(select)
            .spawn()
            .map(drop)
            .map_err(|e| format!("explorer.exe did not start: {e}"))
    }
}

#[cfg(not(any(unix, windows)))]
impl OsLauncher for SystemLauncher {
    fn open(&self, path: &Path) -> Result<(), String> {
        Err(format!("this system cannot open {}", path.display()))
    }
    fn reveal(&self, path: &Path) -> Result<(), String> {
        Err(format!("this system cannot show {}", path.display()))
    }
}
