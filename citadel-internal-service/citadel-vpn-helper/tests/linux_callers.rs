//! Who the helper answers (06 §6.1), on a real Linux as root and as ordinary users. Each refusal
//! has the installed agent admitted beside it, or shows that what the check no longer relies on
//! alone would have said yes. Run by the `vpn_helper_root` CI job.
#![cfg(target_os = "linux")]

mod common;

use std::io::Read;
use std::path::Path;

use citadel_vpn_helper_client::agent_group;
use citadel_vpn_helper_client::wire::{encode, Request, HELPER_PROTOCOL};
use citadel_vpn_helper_client::{status, HelperStatus};
use nix::unistd::{getegid, getresgid, setresgid};

use common::agent::*;
use common::service::*;
use common::*;

/// What the agent, or another program, does when a test runs it. Without CVH_ROLE, nothing.
#[test]
#[ignore]
fn child() {
    let Ok(role) = std::env::var("CVH_ROLE") else {
        return;
    };
    agent_group::put_down().unwrap();
    let ids = getresgid().unwrap();
    let ask = || match status(&socket(), WAIT) {
        HelperStatus::Ready { .. } => "answered",
        _ => "refused",
    };
    match role.as_str() {
        "ask" => println!("CVH {}", ask()),
        "ids" => {
            let gone = status(Path::new("/nonexistent/helper.sock"), WAIT);
            assert_eq!(gone, HelperStatus::Missing);
            let after = getresgid().unwrap();
            println!("CVH {}", ids.effective == ids.real && ids == after);
            println!("CVH {}", ids.saved);
            println!("CVH {}", ask());
        }
        "starts another" => {
            let plain = std::process::Command::new(PLAIN)
                .args(["--ignored", "--exact", "child", "--nocapture"])
                .env("CVH_ROLE", "ask")
                .status();
            assert!(plain.unwrap().success());
        }
        "starts while connecting" => {
            let programs = |n: usize| {
                let groups = (0..n).map(|_| {
                    let out = std::process::Command::new("id").arg("-g").output().unwrap();
                    String::from_utf8(out.stdout).unwrap().trim().to_owned()
                });
                groups.filter(|g| *g == ids.saved.to_string()).count()
            };
            let on = std::sync::atomic::AtomicBool::new(true);
            let with_it = std::thread::scope(|s| {
                s.spawn(|| {
                    while on.load(std::sync::atomic::Ordering::Relaxed) {
                        let _ = status(&socket(), WAIT);
                    }
                });
                let n = programs(300);
                on.store(false, std::sync::atomic::Ordering::Relaxed);
                n
            });
            println!("CVH {with_it}");
            // The control: the group taken up as the whole process's is what a program gets.
            setresgid(ids.real, ids.saved, ids.saved).unwrap();
            println!("CVH {}", programs(3));
        }
        "stay" | "wait" => {
            if role == "wait" {
                println!("CVH {}", getegid());
            }
            let _ = std::io::stdin().read(&mut [0u8; 1]);
        }
        other => panic!("unknown role {other}"),
    }
}

fn hello() -> String {
    let frame = encode(&Request::Hello {
        protocol: HELPER_PROTOCOL,
    });
    frame.iter().map(|b| format!("{b:02x}")).collect()
}

/// A case of callers.py as `user`, with `program`.
fn python(user: u32, case: &str, program: &str) -> String {
    let py = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/common/callers.py");
    sh(&format!("install -m 0755 {py} {DIR}/callers.py"));
    format!(
        "setpriv --reuid {user} --regid {user} --clear-groups python3 {DIR}/callers.py {case} {} {} {program}",
        socket().display(),
        hello()
    )
}

const AS_A_TEST: &str = "--ignored --exact child --nocapture --test-threads=1";

#[test]
#[ignore]
fn the_installed_agent_of_a_listed_user_is_answered_and_nothing_less() {
    install();
    setup();
    let helper = Helper::start(&callers(USER));
    assert_eq!(said(&words(USER, AGENT, "ask")), ["answered"]);
    assert_eq!(said(&words(OTHER_USER, AGENT, "ask")), ["refused"]);
    assert_eq!(said(&words(USER, PLAIN, "ask")), ["refused"]);
    assert_eq!(said(&python(USER, "itself", "-")), ["refused"]);
    let no_new = format!("setpriv --no-new-privs {}", words(USER, AGENT, "ask"));
    assert_eq!(said(&no_new), ["refused"], "it could not take the group");
    let log = helper.log();
    for part in [
        "admitted process",
        &format!("user {USER}, \"{AGENT}\""),
        "its user is not authorised",
        "it was not started as the installed agent",
    ] {
        assert!(log.contains(part), "{part}: {log}");
    }
    // The group must say the agent and nothing else.
    sh(&format!("sed -i 's/^{GROUP}:.*/&nobody/' {ETC}/group"));
    assert_eq!(said(&words(USER, AGENT, "ask")), ["refused"]);
    assert!(helper.log().contains("is not the agent's alone"));
    drop(helper);
    teardown();
}

#[test]
#[ignore]
fn the_agent_has_its_group_only_while_it_connects_and_hands_it_to_nobody() {
    install();
    setup();
    let _helper = Helper::start(&callers(USER));
    let group = group_id().to_string();
    assert_eq!(
        said(&words(USER, AGENT, "ids")),
        ["true", &group, "answered"],
        "put down, and put down again after a failed connect"
    );
    assert_eq!(said(&words(USER, AGENT, "starts another")), ["refused"]);
    assert_eq!(
        said(&words(USER, AGENT, "starts while connecting")),
        ["0", "3"]
    );
    teardown();
}

/// The connection is judged by the process that made it, as it was then.
#[test]
#[ignore]
fn a_connection_does_not_outlive_what_made_it() {
    install();
    setup();
    let helper = Helper::start(&callers(USER));
    // The helper looks only once the process has become the agent: the path alone would say yes.
    helper.pause();
    let becomes = python(USER, "becomes", &format!("{AGENT} {AS_A_TEST}"));
    let mut c = driven(&format!("exec env CVH_ROLE=stay {becomes}"));
    assert_eq!(c.line(), "connected");
    helper.resume();
    assert_eq!(c.line(), "refused");
    drop(c);

    // Even with the agent's group: the process is gone, or its number is another's.
    for reused in [false, true] {
        helper.pause();
        let ends = python(USER, "ends", "-").replacen(
            &format!("--regid {USER}"),
            &format!("--regid {}", group_id()),
            1,
        );
        let mut c = driven(&format!("exec {ends}"));
        let pid: u32 = c.line().parse().expect("a process number");
        let agent = reused.then(|| the_agent_as(pid));
        helper.resume();
        c.say("");
        assert_eq!(c.line(), "refused", "reused: {reused}");
        drop(agent);
    }
    assert!(helper.log().contains("the process that connected is gone"));
    teardown();
}

/// The caller's own view of the files, and whoever debugs it, change nothing.
#[test]
#[ignore]
fn neither_another_view_of_the_files_nor_a_debugger_makes_an_agent() {
    install();
    setup();
    let helper = Helper::start(&callers(USER));
    // Everything right but the file: another one, at the agent's own path, with its group.
    sh(&format!(
        "install -o root -g {GROUP} -m 2755 {PLAIN} {DIR}/other"
    ));
    let elsewhere = format!(
        "unshare --mount --propagation private sh -c \"mount --bind {DIR}/other {AGENT} && {}\"",
        words(USER, AGENT, "ask")
    );
    assert_eq!(said(&elsewhere), ["refused"]);
    let log = helper.log();
    assert!(log.contains("it is not the installed agent"), "{log}");
    let same_name = format!("user {USER}, \"{AGENT}\": it is not the installed agent");
    assert!(log.contains(&same_name), "its path alone says yes: {log}");

    let debugged = python(USER, "debugged", &format!("{AGENT} {AS_A_TEST}"));
    assert_eq!(said(&format!("CVH_ROLE=ask {debugged}")), ["refused"]);

    // Yama would forbid every attach and prove nothing.
    let yama = "/proc/sys/kernel/yama/ptrace_scope";
    let was = std::fs::read_to_string(yama).unwrap_or_default();
    let _ = std::fs::write(yama, "0");
    let looks = |program: &str| {
        let mut c = driven(&format!("exec {}", words(USER, program, "wait")));
        assert_eq!(c.line(), USER.to_string(), "its group is the person's");
        said(&python(USER, "looks", &c.id().to_string()))
    };
    let agent = looks(AGENT);
    let plain = looks(PLAIN);
    let _ = std::fs::write(yama, was);
    assert_eq!(agent, ["not attached", "descriptors hidden"]);
    assert_eq!(plain, ["attached", "descriptors seen"], "the control");
    teardown();
}
