//! The .deb, built around this test binary as its agent, and installed with dpkg.

use std::time::Duration;

use citadel_vpn_helper_client::socket_path;

use super::sh;

pub const AGENT: &str = "/usr/bin/citadel-agent";
pub const OUT: &str = "/tmp/cvh-package";
pub const GRANT: &str = "/etc/polkit-1/rules.d/00-cvh-grant.rules";
const HELPER: &str = env!("CARGO_BIN_EXE_citadel-vpn-helper");

pub struct Removed;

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
pub fn install() -> Removed {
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
