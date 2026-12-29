//! The .deb as a person installs it (06 §6.2), on a real systemd machine as root: once the package
//! is in, its helper answers the agent it installed, for whoever installed it and nobody else.
//! The agent in the package is this test binary, which asks as the real one does.
#![cfg(target_os = "linux")]

mod common;

use std::path::Path;
use std::time::Duration;

use citadel_vpn_helper_client::approval::ask;
use citadel_vpn_helper_client::{socket_path, status, HelperStatus, LINUX_CALLERS, TURN_VPN_OFF};

use common::agent::{said, words, OTHER_USER};
use common::sh;

const AGENT: &str = "/usr/bin/citadel-agent";
const HELPER: &str = env!("CARGO_BIN_EXE_citadel-vpn-helper");
const OUT: &str = "/tmp/cvh-package";
/// Stands in for an administrator who answers the prompt for `OTHER_USER`.
const GRANT: &str = "/etc/polkit-1/rules.d/00-cvh-grant.rules";
const ACTION: &str = "net.avarok.citadel-vpn-helper.authorize";

/// The packaged agent: asks the installed helper what it is, or for the approval.
#[test]
#[ignore]
fn child() {
    let Ok(role) = std::env::var("CVH_ROLE") else {
        return;
    };
    citadel_vpn_helper_client::agent_group::put_down().unwrap();
    if role == "allow me" {
        println!("CVH {:?}", ask());
        return;
    }
    let said = status(socket_path().unwrap(), Duration::from_secs(10));
    let said = match said {
        HelperStatus::Ready { .. } => "answered".to_owned(),
        other => format!("{other:?}"),
    };
    println!("CVH {said}");
}

struct Removed;

impl Drop for Removed {
    fn drop(&mut self) {
        let _ = std::process::Command::new("sh")
            .args([
                "-c",
                &format!("dpkg --purge citadel-agent; rm -rf {OUT} /etc/citadel-vpn-helper {GRANT}; userdel cvh-other"),
            ])
            .status();
    }
}

/// `Removed` puts the machine back when dropped.
fn install() -> Removed {
    let this = std::env::current_exe().unwrap();
    let script = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../scripts/package-linux-agent.sh"
    );
    let removed = Removed;
    // The packaging takes a helper only with an agent that holds the VPN's marker, which this
    // stand-in for one does not: added after the program, where it changes nothing.
    sh(&format!(
        "rm -rf {OUT} && mkdir -m 0755 {OUT} && cp {} {OUT}/agent && \
         printf citadel-vpn-surface:compiled-in >> {OUT}/agent && \
         APPIMAGE_EXTRACT_AND_RUN=1 VPN_HELPER={HELPER} {script} {OUT}/agent 0.0.1 {OUT}",
        this.display()
    ));
    sh(&format!("dpkg -i {OUT}/citadel-agent_0.0.1_*.deb"));
    sh("systemctl is-active citadel-vpn-helper.service");
    let socket = socket_path().unwrap();
    for _ in 0..100 {
        if socket.exists() {
            break;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    removed
}

#[test]
#[ignore]
fn the_package_lets_whoever_installed_it_use_the_vpn() {
    // What sudo tells the package: the test runs under it, as the installation does.
    let installer: u32 = std::env::var("SUDO_UID").unwrap().parse().unwrap();
    assert!(installer >= 1000 && installer != OTHER_USER);
    let _removed = install();
    let group = sh("getent group citadel-vpn-agent | cut -d: -f3,4");
    let (id, members) = group.trim().split_once(':').unwrap();
    assert_eq!(members, "", "the group has no member");
    assert_eq!(
        sh(&format!("stat -c '%a %u %g' {AGENT}")).trim(),
        format!("2755 0 {id}")
    );
    assert_eq!(said(&words(installer, AGENT, "ask")), ["answered"]);
    assert_eq!(said(&words(OTHER_USER, AGENT, "ask")), ["NotAuthorised"]);

    // The control: the same program without what the package gave the installed one.
    let copy = Path::new(OUT).join("copy");
    sh(&format!("install -m 0755 {AGENT} {}", copy.display()));
    let copied = said(&words(installer, copy.to_str().unwrap(), "ask"));
    assert_eq!(copied, ["NotTheAgent"]);
}

/// What a person without internet finds in the apps menu runs the installed agent.
#[test]
#[ignore]
fn the_apps_menu_offers_to_turn_the_vpn_off() {
    let _removed = install();
    let entry = "/usr/share/applications/citadel-vpn-off.desktop";
    let entry = std::fs::read_to_string(entry).unwrap();
    let (program, flag) = TURN_VPN_OFF.split_once(' ').unwrap();
    assert!(entry.contains(&format!("{AGENT} {flag}")), "{entry}");
    for line in ["Name=Turn off Citadel VPN", "Terminal=true"] {
        assert!(entry.lines().any(|l| l == line), "{line}: {entry}");
    }
    // The page names the command alone: an ordinary person's new terminal finds it.
    let found = sh(&format!(
        "setpriv --reuid {OTHER_USER} --regid {OTHER_USER} --clear-groups \
         env -i HOME=/tmp sh -lc 'command -v {program}'"
    ));
    assert_eq!(found.trim(), AGENT);
}

#[test]
#[ignore]
fn anyone_else_may_use_it_once_an_administrator_says_so_and_not_before() {
    let _removed = install();
    sh(&format!(
        "useradd --uid {OTHER_USER} --user-group cvh-other"
    ));
    let callers = || std::fs::read_to_string(LINUX_CALLERS).unwrap();
    let as_shipped = callers();
    let words = |role| words(OTHER_USER, AGENT, role);

    assert_eq!(said(&words("allow me")), ["NotAllowed"]);
    assert_eq!(callers(), as_shipped, "a refused prompt changes nothing");
    assert_eq!(said(&words("ask")), ["NotAuthorised"]);

    std::fs::write(
        GRANT,
        format!(
            "polkit.addRule(function(action, subject) {{ if (action.id == '{ACTION}' && \
             subject.user == 'cvh-other') return polkit.Result.YES; }});\n"
        ),
    )
    .unwrap();
    sh(&format!("chmod 0644 {GRANT}; systemctl restart polkit"));
    // An approval reaches the one file and the one person.
    let as_other = |args: &str| {
        let run = format!("setpriv --reuid {OTHER_USER} --regid {OTHER_USER} --clear-groups pkexec \
             --disable-internal-agent /usr/libexec/citadel-agent/citadel-vpn-helper authorize-user {args}");
        let ran = std::process::Command::new("sh").args(["-c", &run]).status();
        ran.unwrap().code()
    };
    assert_eq!(as_other("--uid 1"), Some(1));
    let other_file = format!("--callers {OUT}/other --uid {OTHER_USER}");
    assert_eq!(as_other(&other_file), Some(1));
    assert_eq!(callers(), as_shipped);

    assert_eq!(said(&words("allow me")), ["Allowed"]);
    let added = format!("{as_shipped}linux_user={OTHER_USER}\n");
    assert_eq!(callers(), added);
    assert_eq!(said(&words("ask")), ["answered"]);
}
