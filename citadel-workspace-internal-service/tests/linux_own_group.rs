//! The group the package gives the agent, on a real Linux as root: no thread of the started agent
//! has it and nothing it starts gets it, built with VPN or without. Run by
//! scripts/vpn-root-tests.sh on a GitHub-hosted runner.
#![cfg(target_os = "linux")]

#[path = "../src/own_group.rs"]
mod own_group;
mod support;

use std::io::{BufRead, BufReader};
use std::os::unix::fs::{chown, PermissionsExt};
use std::os::unix::process::CommandExt;
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

const PERSON: u32 = 4242;
const GROUP: u32 = 47_110;
const DIR: &str = "/opt/cvh-group";

/// `program` as the package installs the agent: root's, and set-group-id to the group.
fn installed(program: &Path) -> String {
    let at = format!("{DIR}/{}", program.file_name().unwrap().to_str().unwrap());
    std::fs::create_dir_all(DIR).unwrap();
    std::fs::set_permissions(DIR, std::fs::Permissions::from_mode(0o755)).unwrap();
    std::fs::copy(program, &at).unwrap();
    chown(&at, Some(0), Some(GROUP)).unwrap();
    std::fs::set_permissions(&at, std::fs::Permissions::from_mode(0o2755)).unwrap();
    at
}

fn as_the_person(program: &str) -> Command {
    let mut command = Command::new(program);
    command.uid(PERSON).gid(PERSON).current_dir("/");
    command
}

/// The real, effective, saved and file-system group of every thread of `pid`.
fn groups(pid: u32) -> Vec<[u32; 4]> {
    let threads = std::fs::read_dir(format!("/proc/{pid}/task")).unwrap();
    let of = |status: String| {
        let line = status.lines().find_map(|l| l.strip_prefix("Gid:")).unwrap();
        let ids: Vec<u32> = line
            .split_whitespace()
            .map(|n| n.parse().unwrap())
            .collect();
        ids.try_into().unwrap()
    };
    threads
        .map(|t| of(std::fs::read_to_string(t.unwrap().path().join("status")).unwrap()))
        .collect()
}

struct Running(Child);

impl Drop for Running {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

#[test]
#[ignore]
fn no_thread_of_the_agent_has_the_packages_group() {
    let agent = installed(Path::new(support::AGENT));
    let home = format!("{DIR}/home");
    std::fs::create_dir_all(&home).unwrap();
    chown(&home, Some(PERSON), Some(PERSON)).unwrap();
    let port = std::net::TcpListener::bind("127.0.0.1:0")
        .and_then(|l| l.local_addr())
        .unwrap();
    let mut command = as_the_person(&agent);
    support::without_agent_env(&mut command)
        .args(support::launcher(
            &port.to_string(),
            &Path::new(&home).join("data"),
        ))
        .env("HOME", &home)
        .env("TMPDIR", &home);
    let mut running = Running(command.spawn().unwrap());
    let started = Instant::now();
    while std::net::TcpStream::connect(port).is_err() {
        assert!(running.0.try_wait().unwrap().is_none(), "the agent ended");
        assert!(started.elapsed() < Duration::from_secs(60), "not listening");
        std::thread::sleep(Duration::from_millis(100));
    }
    let kept = if cfg!(feature = "vpn") { GROUP } else { PERSON };
    let threads = groups(running.0.id());
    assert!(threads.len() > 1, "{threads:?}");
    for thread in threads {
        assert_eq!(thread, [PERSON, PERSON, kept, PERSON]);
    }

    // The control: a program that does nothing about it keeps the group.
    let sleep = installed(&std::fs::canonicalize("/usr/bin/sleep").unwrap());
    let sleeping = Running(as_the_person(&sleep).arg("60").spawn().unwrap());
    while std::fs::read_link(format!("/proc/{}/exe", sleeping.0.id())).unwrap() != Path::new(&sleep)
    {
        std::thread::sleep(Duration::from_millis(10));
    }
    assert_eq!(groups(sleeping.0.id()), [[PERSON, GROUP, GROUP, GROUP]]);
}

/// Prints the group of a program it starts, before and after giving its own back.
#[test]
#[ignore]
fn child() {
    if std::env::var_os("CVH_ROLE").is_none() {
        return;
    }
    let started = || Command::new("id").arg("-g").status().unwrap();
    assert!(started().success());
    own_group::give_back().unwrap();
    assert!(started().success());
}

#[test]
#[ignore]
fn a_program_the_agent_starts_does_not_get_it() {
    let this = installed(&std::env::current_exe().unwrap());
    let mut child = as_the_person(&this)
        .args(["--ignored", "--exact", "child", "--nocapture"])
        .env("CVH_ROLE", "starts")
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let said = BufReader::new(child.stdout.take().unwrap());
    let ids: Vec<u32> = said
        .lines()
        .filter_map(|l| l.unwrap().trim().parse().ok())
        .collect();
    assert!(child.wait().unwrap().success());
    assert_eq!(ids, [GROUP, PERSON]);
}
