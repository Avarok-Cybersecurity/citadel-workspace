//! The helper's binary as its service runs it, in the client's namespace, with its log kept.

use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::Duration;

use super::agent::{words, AGENT, USER};
use super::child::{in_client, ChildProc};
use super::{sh, Running, JOURNAL};

pub const RUN: &str = "/tmp/cvh-run";
pub const WAIT: Duration = Duration::from_secs(10);
const LOG: &str = "/tmp/cvh-run/log";
const HELPER: &str = env!("CARGO_BIN_EXE_citadel-vpn-helper");

pub fn socket() -> PathBuf {
    Path::new(RUN).join("helper.sock")
}

pub struct Helper(Running);

impl Helper {
    pub fn start(callers: &str) -> Self {
        sh(&format!("rm -rf {RUN} && mkdir -m 0755 {RUN}"));
        let file = Path::new(RUN).join("callers");
        std::fs::write(&file, callers).unwrap();
        let child = in_client(Path::new(HELPER))
            .args(["serve", "--socket"])
            .arg(socket())
            .args(["--journal-dir", JOURNAL, "--callers"])
            .arg(file)
            // Any period: nothing here leaves a restore unfinished.
            .args(["--recovery-retry-secs", "30"])
            .stderr(std::fs::File::create(LOG).unwrap())
            .spawn()
            .unwrap();
        let helper = Self(Running(child));
        for _ in 0..100 {
            if listens(&socket()) {
                return helper;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        panic!("the helper never listened: {}", log());
    }

    /// Connections wait in its queue until `resume`.
    pub fn pause(&self) {
        sh(&format!("kill -STOP {}", self.0 .0.id()));
    }

    pub fn resume(&self) {
        sh(&format!("kill -CONT {}", self.0 .0.id()));
    }

    pub fn log(&self) -> String {
        log()
    }
}

fn log() -> String {
    std::fs::read_to_string(LOG).unwrap()
}

/// What an administrator runs.
pub fn stop_by_hand() -> std::process::Output {
    Command::new(HELPER)
        .args(["stop", "--journal-dir", JOURNAL])
        .output()
        .unwrap()
}

/// `script` as a process a test talks to; it must end in `exec`.
pub fn driven(script: &str) -> ChildProc {
    let mut cmd = Command::new("sh");
    cmd.args(["-c", script]);
    ChildProc::start(cmd, script)
}

/// The installed agent, really running, as the process number `pid`, which is free.
pub fn the_agent_as(pid: u32) -> Running {
    let start = || -> Child {
        std::fs::write("/proc/sys/kernel/ns_last_pid", (pid - 1).to_string()).unwrap();
        Command::new("sh")
            .args(["-c", &format!("exec {}", words(USER, AGENT, "stay"))])
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .spawn()
            .unwrap()
    };
    for _ in 0..200 {
        let child = Running(start());
        if child.0.id() != pid {
            continue;
        }
        let exe = format!("/proc/{pid}/exe");
        for _ in 0..200 {
            if std::fs::read_link(&exe).is_ok_and(|p| p == Path::new(AGENT)) {
                return child;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        panic!("process {pid} never became the agent");
    }
    panic!("the process number {pid} never came round again");
}

/// The helper opens its socket to callers once it listens: a file that is only there refuses them.
fn listens(socket: &std::path::Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    std::fs::metadata(socket).is_ok_and(|file| file.permissions().mode() & 0o777 == 0o666)
}
