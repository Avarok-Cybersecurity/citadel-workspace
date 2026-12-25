//! An edge's files and two seats of one pair, for a client's end-to-end test against the real
//! edge binary (citadel_sdk's `datagram_pair_edge`), which cannot use this crate's test helpers.
//!
//!   cargo run --example pair_seat_fixture -- <dir> <pair byte>
//!
//! Writes the edge's secret, certificate and key into `<dir>` (`tests/common`'s `vars_in`, with
//! the certificate made for 127.0.0.1, the host it serves here) and prints, one per line:
//! `env NAME=VALUE` for each variable the edge reads, `hash <hex>` of its certificate, and
//! `seat0 <token>` / `seat1 <token>`, the two sides of pair `<pair byte>`, minted as the Worker
//! mints them. Nothing listens: the caller runs the edge with these variables.

#[path = "../tests/common/mod.rs"]
mod common;

use wtransport::Identity;

const HOST: &str = "127.0.0.1";
/// The seats' lifetime: one test's run.
const SEAT_SECS: i64 = 600;

fn main() {
    let mut args = std::env::args().skip(1);
    let (Some(dir), Some(pair)) = (args.next(), args.next()) else {
        eprintln!("usage: pair_seat_fixture <dir> <pair byte>");
        std::process::exit(2);
    };
    let Ok(pair) = pair.parse::<u8>() else {
        eprintln!("the pair byte is 0..=255");
        std::process::exit(2);
    };
    let dir = std::path::PathBuf::from(dir);
    std::fs::create_dir_all(&dir).expect("the fixture directory");
    // Pairs never reach a workspace: the upstream is a port nothing listens on.
    let vars = common::vars_in(&dir, 9, &[("EDGE_HOST", HOST)]);
    let identity = Identity::self_signed([HOST]).expect("a certificate");
    common::write_identity(&dir, &identity);
    let mut names: Vec<_> = vars.iter().collect();
    names.sort();
    for (name, value) in names {
        println!("env {name}={value}");
    }
    let hash = identity.certificate_chain().as_slice()[0].hash();
    let hex: String = hash.as_ref().iter().map(|b| format!("{b:02x}")).collect();
    println!("hash {hex}");
    for side in 0..2u8 {
        let token = common::pair::mint(
            common::SECRET,
            common::EDGE_ID,
            pair,
            side,
            SEAT_SECS,
            common::pair::RATE,
        );
        println!("seat{side} {token}");
    }
}
