//! The shipped binary with an unattended VPN start-up file (src/vpn_startup_setup.rs): however
//! its account's run or its `--vpn-deregister` ends, the process ends with it, saying why. The
//! whole life of an account against a real server is the agent repository's
//! `the_unattended_account_is_registered_once`.
//!
//! Control: end the run without ending the process (`ends_the_process` doing nothing) -> the
//! agent keeps running and the first two tests fail.
#![cfg(all(unix, feature = "vpn"))]

mod support;

use std::os::unix::fs::PermissionsExt;
use std::path::PathBuf;
use std::process::Output;

const SAMPLE: &str = include_str!("../../deploy/turn/test/vpn-proof-startup-client.toml");
const SAMPLE_SERVER: &str = "proof.staging.example.net:12349";
const SAMPLE_PASSWORD_FILE: &str = "/run/credentials/citadel-vpn-proof.service/password";
const PASSWORD: &str = "never printed";

/// The proof's own start-up file, naming a loopback port nothing listens on.
fn startup_file(dir: &tempfile::TempDir) -> PathBuf {
    let closed = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let server = closed.local_addr().unwrap().to_string();
    drop(closed);
    let secret = dir.path().join("password");
    std::fs::write(&secret, PASSWORD).unwrap();
    std::fs::set_permissions(&secret, std::fs::Permissions::from_mode(0o600)).unwrap();
    for part in [SAMPLE_SERVER, SAMPLE_PASSWORD_FILE] {
        assert!(SAMPLE.contains(part), "the sample no longer says {part}");
    }
    let file = dir.path().join("vpn-proof.toml");
    let text = SAMPLE
        .replace(SAMPLE_SERVER, &server)
        .replace(SAMPLE_PASSWORD_FILE, secret.to_str().unwrap());
    std::fs::write(&file, text).unwrap();
    file
}

fn refused(output: &Output, why: &str) {
    let stderr = String::from_utf8_lossy(&output.stderr);
    let stdout = String::from_utf8_lossy(&output.stdout);
    assert_eq!(output.status.code(), Some(1), "{stderr}");
    assert!(stderr.contains(why), "{stderr}");
    assert!(!stderr.contains(PASSWORD) && !stdout.contains(PASSWORD));
}

#[test]
fn a_registration_that_cannot_be_made_ends_the_agent_with_the_reason() {
    let dir = tempfile::tempdir().unwrap();
    let file = startup_file(&dir);
    let startup = ["--vpn-startup", file.to_str().unwrap()];
    let output = support::agent_that_exits("vpn-register", None, &startup);
    refused(&output, "registering vpnproof-turn2 was refused");
}

#[test]
fn a_deregistration_of_an_account_the_store_does_not_hold_fails() {
    let dir = tempfile::tempdir().unwrap();
    let file = startup_file(&dir);
    let startup = ["--vpn-startup", file.to_str().unwrap(), "--vpn-deregister"];
    let output = support::agent_that_exits("vpn-deregister", None, &startup);
    refused(&output, "this agent holds no account vpnproof-turn2");
}

#[test]
fn a_deregistration_that_names_no_file_is_refused_at_launch() {
    let output = support::agent_that_exits("vpn-no-file", None, &["--vpn-deregister"]);
    refused(&output, "--vpn-deregister needs the start-up file");
}
