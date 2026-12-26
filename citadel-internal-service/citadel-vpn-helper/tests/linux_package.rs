//! The .deb as a person installs it (06 §6.2), on a real systemd machine as root: once the package
//! is in, its helper answers the agent it installed, for whoever installed it and nobody else.
//! The agent in the package is this test binary, which asks as the real one does.
#![cfg(target_os = "linux")]

mod common;

use std::path::Path;
use std::time::Duration;

use citadel_vpn_helper_client::{socket_path, status, HelperStatus};

use common::agent::{said, words, OTHER_USER};
use common::sh;

const AGENT: &str = "/usr/bin/citadel-agent";
const HELPER: &str = env!("CARGO_BIN_EXE_citadel-vpn-helper");
const OUT: &str = "/tmp/cvh-package";

/// The packaged agent: asks the installed helper what it is.
#[test]
#[ignore]
fn child() {
    if std::env::var("CVH_ROLE").is_err() {
        return;
    }
    citadel_vpn_helper_client::agent_group::put_down().unwrap();
    let said = status(socket_path().unwrap(), Duration::from_secs(10));
    println!("CVH {}", matches!(said, HelperStatus::Ready { .. }));
}

struct Removed;

impl Drop for Removed {
    fn drop(&mut self) {
        let _ = std::process::Command::new("sh")
            .args([
                "-c",
                &format!("dpkg --purge citadel-agent; rm -rf {OUT} /etc/citadel-vpn-helper"),
            ])
            .status();
    }
}

#[test]
#[ignore]
fn the_package_lets_whoever_installed_it_use_the_vpn() {
    // What sudo tells the package: the test runs under it, as the installation does.
    let installer: u32 = std::env::var("SUDO_UID").unwrap().parse().unwrap();
    assert!(installer >= 1000 && installer != OTHER_USER);
    let this = std::env::current_exe().unwrap();
    let script = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../scripts/package-linux-agent.sh"
    );
    let _removed = Removed;
    sh(&format!(
        "rm -rf {OUT}; APPIMAGE_EXTRACT_AND_RUN=1 VPN_HELPER={HELPER} {script} {} 0.0.1 {OUT}",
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
    assert_eq!(said(&words(installer, AGENT, "ask")), ["true"]);
    assert_eq!(said(&words(OTHER_USER, AGENT, "ask")), ["false"]);

    // The control: the same program without what the package gave the installed one.
    let copy = Path::new(OUT).join("copy");
    sh(&format!("install -m 0755 {AGENT} {}", copy.display()));
    let copied = said(&words(installer, copy.to_str().unwrap(), "ask"));
    assert_eq!(copied, ["false"]);
}
