//! The production server as its own process, the binary people deploy started with the same
//! config the in-process server takes ([`server_config_toml`]), so a test can stop it the way a
//! machine does: killed, its sockets closed by the OS, nothing of it left running.
//!
//! The binary runs under a shell that holds the test's end of a pipe and kills the server once
//! that pipe closes: when [`ServerProcess::kill`] closes it, and when the test's process ends by
//! any road, a panic included (the logging hook exits without dropping anything).

use crate::production_config::server_config_toml;
use crate::production_server::{sign_in_dir, sign_in_without_admission};
use citadel_internal_service_test_common::get_free_port;
use std::net::{SocketAddr, TcpStream};
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

/// How long the binary has to start listening.
const LISTENS_WITHIN: Duration = Duration::from_secs(120);
/// `$0 --config $1`, SIGKILLed as the shell's stdin closes; the shell ends with it. A background
/// job's stdin is /dev/null, so the pipe is read through descriptor 3.
const SUPERVISED: &str = r#"exec 3<&0; "$0" --config "$1" 3<&- & s=$!; (cat <&3 >/dev/null; kill -9 "$s" 2>/dev/null) & wait "$s""#;

/// A running server process; killed when dropped.
pub struct ServerProcess {
    child: Child,
    pub addr: SocketAddr,
    _config: tempfile::TempDir,
}

impl ServerProcess {
    /// `binary` (the test's `CARGO_BIN_EXE_citadel-workspace-server-kernel`) on a free loopback
    /// port, PQ sign-in without a human check, `extra_toml` and `identity` added.
    pub fn start(binary: &Path, extra_toml: &str, identity: &str) -> Self {
        assert!(
            std::env::var("WORKSPACE_BIND_ADDR").is_err(),
            "WORKSPACE_BIND_ADDR is set; the server would bind it instead of the test's port"
        );
        let addr = SocketAddr::from(([127, 0, 0, 1], get_free_port()));
        let tail = format!(
            "{extra_toml}\n{}",
            sign_in_without_admission(&sign_in_dir())
        );
        let dir = tempfile::tempdir().expect("config dir");
        let config = dir.path().join("kernel.toml");
        std::fs::write(&config, server_config_toml(addr, &tail, identity)).expect("config");
        let mut child = Command::new("/bin/sh")
            .args(["-c", SUPERVISED])
            .arg(binary)
            .arg(&config)
            .stdin(Stdio::piped())
            .env_remove("WORKSPACE_MASTER_PASSWORD")
            .spawn()
            .expect("the server binary starts");
        let started = Instant::now();
        while TcpStream::connect(addr).is_err() {
            if let Ok(Some(status)) = child.try_wait() {
                panic!("the server exited before listening on {addr}: {status}");
            }
            assert!(
                started.elapsed() < LISTENS_WITHIN,
                "the server never listened on {addr}"
            );
            std::thread::sleep(Duration::from_millis(100));
        }
        Self {
            child,
            addr,
            _config: dir,
        }
    }

    /// Kills the server (SIGKILL) and waits for it to be gone.
    pub fn kill(&mut self) {
        drop(self.child.stdin.take());
        let _ = self.child.wait();
    }
}

impl Drop for ServerProcess {
    fn drop(&mut self) {
        self.kill();
    }
}
