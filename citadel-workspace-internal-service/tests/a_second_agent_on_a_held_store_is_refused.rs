//! Two agents on one store lose accounts: the second one's opening sweep removes the files the
//! first is still writing (citadel_internal_service::store_lock). The shipped binary, started
//! twice on one data directory and two ports, as a second agent started by hand would be: the
//! second is refused before it opens the store, saying which store and why, and the same command
//! starts once the first agent has ended. A store held by another agent is never offered for a
//! fresh start either, even with the launcher's consent, whatever its format says.

mod support;

use citadel_internal_service::data_format::FORMAT_MARKER;
use citadel_internal_service::store_lock::StoreLock;
use citadel_internal_service_test_common::get_free_port;
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Output, Stdio};
use std::time::{Duration, Instant};

/// Far longer than a cold start takes (it opens its stores and binds in well under a second).
const WITHIN: Duration = Duration::from_secs(60);
const DATA_NAME: &str = "held-store-data";
/// fresh_start::START_FRESH_EXIT_CODE: what an agent that offers a fresh start exits with.
const START_FRESH_EXIT_CODE: i32 = 65;

/// A scratch HOME and TMPDIR holding the data directory; the agents still running when it ends
/// are killed first.
struct Scene {
    root: PathBuf,
    agents: Vec<Child>,
}

impl Scene {
    fn new(name: &str) -> Self {
        let root = std::env::temp_dir().join(format!("held-store-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("home")).unwrap();
        Self {
            root,
            agents: Vec::new(),
        }
    }

    fn data(&self) -> PathBuf {
        self.root.join(DATA_NAME)
    }

    /// The shipped binary with this version's launcher arguments, on `bind` and the scene's data.
    fn agent(&self, bind: SocketAddr, stderr: Stdio, extra: &[&str]) -> Child {
        let mut command = Command::new(support::AGENT);
        support::without_agent_env(&mut command)
            .args(support::launcher(&bind.to_string(), &self.data()))
            .args(extra)
            .env("HOME", self.root.join("home"))
            .env("TMPDIR", &self.root)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(stderr)
            .spawn()
            .expect("the agent binary runs")
    }

    /// An agent on `bind` that keeps running, once it answers there.
    fn running(&mut self, bind: SocketAddr) -> usize {
        let log = std::fs::File::create(self.root.join(format!("{}.log", bind.port()))).unwrap();
        let mut agent = self.agent(bind, Stdio::from(log), &[]);
        let started = Instant::now();
        while !answers(bind) {
            if let Some(status) = agent.try_wait().unwrap() {
                panic!("the agent on {bind} exited ({status}): {}", self.log(bind));
            }
            assert!(started.elapsed() < WITHIN, "{bind} never answered");
            std::thread::sleep(Duration::from_millis(100));
        }
        self.agents.push(agent);
        self.agents.len() - 1
    }

    /// An agent on `bind`, run to its exit; one still running after `WITHIN` is killed and the
    /// test fails, since it opened the store another agent holds.
    fn refused(&self, bind: SocketAddr, extra: &[&str]) -> Output {
        let mut agent = self.agent(bind, Stdio::piped(), extra);
        let started = Instant::now();
        while agent.try_wait().unwrap().is_none() {
            if started.elapsed() > WITHIN || answers(bind) {
                agent.kill().unwrap();
                let _ = agent.wait();
                panic!("a second agent started on the store another agent holds");
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        agent.wait_with_output().unwrap()
    }

    fn end(&mut self, which: usize) {
        let mut agent = self.agents.remove(which);
        agent.kill().unwrap();
        agent.wait().unwrap();
    }

    fn log(&self, bind: SocketAddr) -> String {
        std::fs::read_to_string(self.root.join(format!("{}.log", bind.port()))).unwrap_or_default()
    }
}

impl Drop for Scene {
    fn drop(&mut self) {
        for agent in &mut self.agents {
            let _ = agent.kill();
            let _ = agent.wait();
        }
        let _ = std::fs::remove_dir_all(&self.root);
    }
}

fn loopback() -> SocketAddr {
    SocketAddr::from(([127, 0, 0, 1], get_free_port()))
}

fn answers(bind: SocketAddr) -> bool {
    TcpStream::connect_timeout(&bind, Duration::from_millis(500)).is_ok()
}

fn names_the_store(said: &str, data: &Path) -> bool {
    // The name, not the whole path: the error reaches stderr Debug-quoted, which doubles a
    // Windows path's backslashes.
    let name = data.file_name().unwrap().to_str().unwrap();
    said.contains(name) && said.contains("Another Citadel agent is already running")
}

#[test]
fn a_second_agent_on_a_held_store_is_refused_until_the_first_ends() {
    let mut scene = Scene::new("second");
    let first = scene.running(loopback());

    let second = loopback();
    let output = scene.refused(second, &[]);
    let said = String::from_utf8_lossy(&output.stderr);
    assert!(!output.status.success(), "{said}");
    assert!(names_the_store(&said, &scene.data()), "{said}");
    assert!(
        !answers(second),
        "the refused agent bound nothing that stayed"
    );

    scene.end(first);
    scene.running(second);
}

/// An earlier agent's store, held by the agent running on it (this test holds its lock, as an
/// agent does), and a newer agent started with the launcher's consent to start fresh from it.
#[test]
fn a_held_store_is_never_started_fresh_from() {
    let scene = Scene::new("fresh");
    let data = scene.data();
    std::fs::create_dir_all(&data).unwrap();
    std::fs::write(data.join(FORMAT_MARKER), "1").unwrap();
    std::fs::write(data.join("accounts.db"), b"the running agent's accounts").unwrap();
    let running = StoreLock::hold_dir(&data).unwrap();

    let consent = data.to_str().unwrap();
    let output = scene.refused(loopback(), &["--start-fresh-from", consent]);
    let said = String::from_utf8_lossy(&output.stderr);
    assert!(!output.status.success(), "{said}");
    assert_ne!(
        output.status.code(),
        Some(START_FRESH_EXIT_CODE),
        "not offered: {said}"
    );
    assert!(names_the_store(&said, &data), "{said}");
    let kept = std::fs::read(data.join("accounts.db")).unwrap();
    assert_eq!(
        kept, b"the running agent's accounts",
        "the store is where it was"
    );
    drop(running);
}
