//! `citadel-agent --connect-vpn` against the shipped binary running as an agent: it finds the agent
//! by what the launcher left, is let in by the token, and prints the agent's own answer. The VPN
//! really coming on is `vpn_one_click_turns_it_on_and_off` in the workspace server's tests.
//!
//! Control: leave the token out of the request (vpn_connect.rs) -> the agent does not take it.
#![cfg(all(unix, feature = "vpn"))]

mod support;

use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

const TOKEN: &str = "a-token-of-this-start";

/// The agent, killed with the test that started it.
struct Agent(Child);

impl Drop for Agent {
    fn drop(&mut self) {
        self.0.kill().expect("the agent ends");
        self.0.wait().expect("its status");
    }
}

/// An agent on a port of its own, answering there.
fn agent(home: &Path) -> (Agent, String) {
    let free = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let address = free.local_addr().unwrap().to_string();
    drop(free);
    let mut command = Command::new(support::AGENT);
    let started = support::without_agent_env(&mut command)
        .args(support::launcher(&address, &home.join("data")))
        .env("HOME", home)
        .env("CITADEL_NOTICE_TOKEN", TOKEN)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .expect("the agent binary runs");
    let agent = Agent(started);
    let since = Instant::now();
    while std::net::TcpStream::connect(&address).is_err() {
        assert!(since.elapsed() < Duration::from_secs(60), "never answered");
        std::thread::sleep(Duration::from_millis(100));
    }
    (agent, address)
}

/// What the command says, and whether the VPN is on.
fn click(runtime: &Path, left: &str) -> (bool, String) {
    std::fs::create_dir_all(runtime.join("citadel-agent")).unwrap();
    std::fs::write(runtime.join("citadel-agent/notices"), left).unwrap();
    let output = Command::new(support::AGENT)
        .arg("--connect-vpn")
        .env("XDG_RUNTIME_DIR", runtime)
        .output()
        .expect("the command runs");
    let said = String::from_utf8([output.stdout, output.stderr].concat()).unwrap();
    (output.status.success(), said.trim().to_owned())
}

#[test]
fn the_running_agent_answers_and_only_its_token_is_let_in() {
    let home = tempfile::tempdir().unwrap();
    let (agent, address) = agent(home.path());
    let runtime = home.path().join("run");
    let with = |token: &str| click(&runtime, &format!("{address}\n{token}\n"));
    assert_eq!(with(TOKEN), (false, "Sign in to use the VPN".into()));
    let not_taken = "Citadel Agent did not take this. Turn the VPN on in Citadel.";
    assert_eq!(with("another-token"), (false, not_taken.into()));
    drop(agent);
    let not_running = "Citadel Agent isn't running. Open it, then try again.";
    assert_eq!(with(TOKEN), (false, not_running.into()));
}
