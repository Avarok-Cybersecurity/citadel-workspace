//! An installed agent for the caller tests: this test binary, copied to a root-owned file that is
//! set-group-id to a reserved group, and ordinary users to run it as.

use std::os::unix::fs::MetadataExt;
use std::path::Path;
use std::process::{Command, Stdio};

use super::{sh, AGENT_GROUP};

pub const DIR: &str = "/opt/cvh";
pub const AGENT: &str = "/opt/cvh/agent";
/// The same program without the group.
pub const PLAIN: &str = "/opt/cvh/plain";
pub const GROUP: &str = "cvh-agent";
pub const USER: u32 = 4242;
pub const OTHER_USER: u32 = 4243;

/// Before `setup`, which copies /etc for the helper. The user has a name: a FUSE mount asks for it.
pub fn install() {
    let this = std::env::current_exe().unwrap();
    let this = this.display();
    sh(&format!(
        "getent group {GROUP} >/dev/null || groupadd --gid {AGENT_GROUP} {GROUP}; \
         getent passwd {USER} >/dev/null || useradd --uid {USER} --user-group cvh-user; mkdir -p -m 0755 {DIR} && \
         install -o root -g {GROUP} -m 2755 {this} {AGENT} && install -o root -g root -m 0755 {this} {PLAIN}"
    ));
}

pub fn callers(user: u32) -> String {
    format!("linux_user={user}\nlinux_agent_path={AGENT}\nlinux_agent_group={GROUP}\n")
}

pub fn group_id() -> u32 {
    std::fs::metadata(AGENT).unwrap().gid()
}

/// Whether this process is the installed agent. If not, runs the test `name` as it, by root, and
/// fails if that fails: a test drives the helper only as the program it admits.
pub fn is_the_agent(name: &str) -> bool {
    if std::env::current_exe().unwrap() == Path::new(AGENT) {
        citadel_vpn_helper_client::agent_group::put_down().unwrap();
        return true;
    }
    install();
    let ran = Command::new(AGENT)
        .args([
            "--ignored",
            "--exact",
            name,
            "--nocapture",
            "--test-threads=1",
        ])
        .status()
        .unwrap();
    assert!(ran.success(), "{name}, as the installed agent");
    false
}

/// The shell words that run the `child` test of `program` as `user` with `role`.
pub fn words(user: u32, program: &str, role: &str) -> String {
    format!(
        "setpriv --reuid {user} --regid {user} --clear-groups env CVH_ROLE='{role}' \
         {program} --ignored --exact child --nocapture --test-threads=1"
    )
}

/// What the `child` test says when `script` runs it: its `CVH` lines.
pub fn said(script: &str) -> Vec<String> {
    let out = Command::new("sh")
        .args(["-c", script])
        .stdin(Stdio::null())
        .output()
        .unwrap();
    let text = String::from_utf8_lossy(&out.stdout);
    let words: Vec<String> = text
        .lines()
        .filter_map(|l| l.split_once("CVH ").map(|(_, w)| w.trim().to_owned()))
        .collect();
    assert!(
        !words.is_empty(),
        "{script} said nothing: {text}{}",
        String::from_utf8_lossy(&out.stderr)
    );
    words
}
