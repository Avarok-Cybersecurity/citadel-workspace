//! The helper as a service: recover first (12.3), then accept the installed agent alone on a
//! local socket (no network listener, ever), whether or not the recovery finished. One agent at a time; one thread owns the machine.

pub mod args;
mod authorize;
mod beside;
mod caller;
mod ear;
#[cfg(feature = "fake-os")]
pub mod fake_os;
mod hangup;
mod lending;
mod listen;
pub mod peer;
#[cfg(target_os = "linux")]
mod peer_linux;
#[cfg(target_os = "linux")]
mod put_back;
mod session;
mod stop_file;

use std::process::ExitCode;
use std::time::{SystemTime, UNIX_EPOCH};

use args::Command;

struct Stderr;

impl log::Log for Stderr {
    fn enabled(&self, m: &log::Metadata<'_>) -> bool {
        m.level() <= log::Level::Info
    }
    fn log(&self, r: &log::Record<'_>) {
        if self.enabled(r.metadata()) {
            eprintln!("{} {}", r.level(), r.args());
        }
    }
    fn flush(&self) {}
}

pub(crate) fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

pub fn main() -> ExitCode {
    let _ = log::set_logger(&Stderr).map(|_| log::set_max_level(log::LevelFilter::Info));
    let argv: Vec<String> = std::env::args().skip(1).collect();
    let result = match args::parse(&argv) {
        Err(e) => Err(std::io::Error::new(std::io::ErrorKind::InvalidInput, e)),
        Ok(Command::Serve {
            socket,
            journal_dir,
            callers,
            recovery_retry,
        }) => session::serve(&socket, &journal_dir, &callers, recovery_retry),
        Ok(Command::Stop { journal_dir }) => stop_file::ask(&journal_dir),
        #[cfg(target_os = "linux")]
        Ok(Command::PutBack { journal_dir }) => put_back::put_back(&journal_dir),
        #[cfg(not(target_os = "linux"))]
        Ok(Command::PutBack { .. }) => Err(std::io::ErrorKind::Unsupported.into()),
        Ok(Command::AuthorizeUser { uid }) => authorize::authorize(uid),
    };
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("citadel-vpn-helper: {e}");
            ExitCode::FAILURE
        }
    }
}
