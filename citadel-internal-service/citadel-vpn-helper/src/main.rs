//! `citadel-vpn-helper`: started by launchd or systemd with every path on its command line
//! (packaging/), never by hand and never with defaults.

#[cfg(unix)]
fn main() -> std::process::ExitCode {
    citadel_vpn_helper::server::main()
}

#[cfg(not(unix))]
fn main() -> std::process::ExitCode {
    eprintln!("citadel-vpn-helper: this system's helper is phase 2 (docs/plans/vpn/16-phasing.md)");
    std::process::ExitCode::FAILURE
}
