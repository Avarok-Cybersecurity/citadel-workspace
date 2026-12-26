//! A process a root test drives line by line: this test binary again, inside the client's
//! namespace with the private /etc. Every wait is bounded, so a child that stops answering fails
//! its test with what it said instead of hanging the job, and no child outlives its test.

use std::io::{BufRead, BufReader, Write};
use std::path::Path;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::time::{Duration, Instant};

use citadel_vpn::OnAgentGone;

use super::{CLIENT, ETC};

/// Longer than any one step of a child (a helper's apply, a restore, a canary), far shorter than
/// the job's timeout.
pub const CHILD_WAIT: Duration = Duration::from_secs(60);

pub struct ChildProc {
    child: Child,
    what: String,
    stdin: Option<ChildStdin>,
    lines: Receiver<String>,
}

/// `exe` inside the client's namespace, with the private /etc and without systemd-resolved.
pub fn in_client(exe: &Path) -> Command {
    let wrap = format!(
        "mount --bind {ETC} /etc && (mount -t tmpfs tmpfs /run/systemd/resolve 2>/dev/null || true) && exec \"$0\" \"$@\""
    );
    let mut cmd = Command::new("ip");
    cmd.args([
        "netns",
        "exec",
        CLIENT,
        "unshare",
        "--mount",
        "--propagation",
        "private",
        "sh",
        "-c",
        &wrap,
    ])
    .arg(exe);
    cmd
}

/// This test binary's `child` test with `role`, inside the client's namespace.
pub fn spawn(role: &str, gone: OnAgentGone) -> ChildProc {
    let exe = std::env::current_exe().unwrap();
    let mut cmd = in_client(&exe);
    cmd.args([
        "--ignored",
        "--exact",
        "child",
        "--nocapture",
        "--test-threads=1",
    ])
    .env("CVH_ROLE", role)
    .env("CVH_GONE", format!("{gone:?}"));
    ChildProc::start(cmd, &format!("{role} ({gone:?})"))
}

impl ChildProc {
    /// Starts `cmd` with piped stdin and stdout; `what` names it in a failure.
    pub fn start(mut cmd: Command, what: &str) -> Self {
        let mut child = cmd
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .expect("spawns");
        let stdin = child.stdin.take();
        let stdout = BufReader::new(child.stdout.take().unwrap());
        let (tx, lines) = mpsc::channel();
        std::thread::spawn(move || {
            for line in stdout.lines() {
                let Ok(line) = line else { return };
                if let Some((_, word)) = line.split_once("CVH ") {
                    if tx.send(word.trim().to_owned()).is_err() {
                        return;
                    }
                }
            }
        });
        Self {
            child,
            what: what.to_owned(),
            stdin,
            lines,
        }
    }

    /// The next protocol word (`CVH <word>`, wherever it starts on its line: the first shares
    /// the harness's `test child ... `), skipping the harness's own output; `EOF` once the child
    /// has closed its output.
    pub fn line(&mut self) -> String {
        match self.lines.recv_timeout(CHILD_WAIT) {
            Ok(word) => word,
            Err(RecvTimeoutError::Disconnected) => "EOF".into(),
            Err(RecvTimeoutError::Timeout) => {
                panic!("{}: no line within {CHILD_WAIT:?}", self.what)
            }
        }
    }

    pub fn id(&self) -> u32 {
        self.child.id()
    }

    pub fn say(&mut self, word: &str) {
        if let Some(stdin) = self.stdin.as_mut() {
            let _ = writeln!(stdin, "{word}");
        }
    }

    /// Closes the child's input first (a child reading commands ends at its end), then waits for
    /// it to exit.
    pub fn wait(mut self) {
        self.stdin = None;
        let deadline = Instant::now() + CHILD_WAIT;
        while Instant::now() < deadline {
            if self.child.try_wait().expect("waits").is_some() {
                return;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        panic!("{}: still running after {CHILD_WAIT:?}", self.what);
    }
}

impl Drop for ChildProc {
    fn drop(&mut self) {
        if let Ok(None) = self.child.try_wait() {
            let _ = self.child.kill();
            let _ = self.child.wait();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sh(script: &str) -> ChildProc {
        let mut cmd = Command::new("sh");
        cmd.args(["-c", script]);
        ChildProc::start(cmd, script)
    }

    #[test]
    fn a_child_reading_commands_ends_when_waited_for() {
        let mut c = sh("echo 'test noise'; echo 'CVH UP'; while read l; do :; done");
        assert_eq!(c.line(), "UP");
        let started = Instant::now();
        c.wait();
        assert!(started.elapsed() < Duration::from_secs(5));
    }

    /// With one test thread libtest prints `test child ... ` before the test runs, so under
    /// --nocapture the child's first word shares that line.
    #[test]
    fn a_word_after_the_harness_line_is_read() {
        let mut c = sh("printf 'running 1 test\\ntest child ... CVH UP\\nCVH HELD\\n'");
        assert_eq!(c.line(), "UP");
        assert_eq!(c.line(), "HELD");
        assert_eq!(c.line(), "EOF");
        c.wait();
    }

    #[test]
    fn a_child_that_ends_reads_as_eof() {
        let mut c = sh("echo 'CVH DONE'");
        assert_eq!(c.line(), "DONE");
        assert_eq!(c.line(), "EOF");
        c.wait();
    }
}
