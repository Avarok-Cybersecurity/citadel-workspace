#![cfg(not(target_family = "wasm"))]
//! The datagram pair against the real edge (deploy/wt-edge): two SDK peers on the server relay
//! agree on a pair, sit down in the edge's `/p/<token>` seats with tokens minted as the Worker
//! mints them, prove the seats at the full datagram size, and their unreliable channel crosses
//! the edge. The other pair cases run against the SDK's test relay, which this holds to the edge.
//!
//! It needs the edge binary and its fixture, built from the same commit, named by
//! `CITADEL_WT_EDGE_BIN` and `CITADEL_WT_EDGE_FIXTURE` (deploy/wt-edge's `pair_seat_fixture`
//! example); CI's wt-edge job builds both and runs it by name:
//! `cargo nextest run -p citadel_sdk --features localhost-testing --test it --run-ignored all
//! -E 'test(/^datagram_pair_edge::/)'`.
//!
//! Control: change the last digit of each seat's token. The edge refuses a token whose tag does not
//! verify, so neither end sits down and no channel crosses.

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::relay_pair::seat_run::{run, Case, SeatSource};
    use citadel_io::tokio;
    use citadel_sdk::prelude::*;
    use std::collections::HashMap;
    use std::io::{BufRead, BufReader};
    use std::process::{Child, Command, Stdio};
    use std::sync::Arc;
    use std::time::Duration;

    /// The fixture's pair byte: any, as each run has its own edge.
    const PAIR: &str = "7";
    const READY: &str = "relaying WebTransport on udp ";
    /// An edge that has not bound within this is broken.
    const START_WITHIN: Duration = Duration::from_secs(30);

    fn path_of(var: &str) -> String {
        std::env::var(var).unwrap_or_else(|_| panic!("{var} names the binary (see this file)"))
    }

    /// What the fixture printed: the edge's variables, its certificate's hash, and both seats.
    struct Fixture {
        env: HashMap<String, String>,
        hash: [u8; 32],
        seats: [String; 2],
    }

    fn fixture(dir: &std::path::Path) -> Fixture {
        let out = Command::new(path_of("CITADEL_WT_EDGE_FIXTURE"))
            .arg(dir)
            .arg(PAIR)
            .output()
            .expect("the fixture runs");
        assert!(out.status.success(), "the fixture failed");
        let (mut env, mut hash, mut seats) = (HashMap::new(), None, [None, None]);
        for line in String::from_utf8(out.stdout).unwrap().lines() {
            let (kind, value) = line.split_once(' ').expect("kind value");
            match kind {
                "env" => {
                    let (name, value) = value.split_once('=').expect("NAME=VALUE");
                    env.insert(name.to_string(), value.to_string());
                }
                "hash" => hash = Some(hex32(value)),
                "seat0" => seats[0] = Some(value.to_string()),
                "seat1" => seats[1] = Some(value.to_string()),
                other => panic!("the fixture printed {other:?}"),
            }
        }
        Fixture {
            env,
            hash: hash.expect("a hash"),
            seats: seats.map(|s| s.expect("both seats")),
        }
    }

    fn hex32(hex: &str) -> [u8; 32] {
        let bytes: Vec<u8> = (0..hex.len())
            .step_by(2)
            .map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap())
            .collect();
        bytes.try_into().expect("32 bytes")
    }

    /// The edge process this test started; killed by its own PID when dropped.
    struct Edge(Child);

    impl Drop for Edge {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }

    /// Starts the edge with `env` and returns it with the UDP port it bound.
    fn start(env: &HashMap<String, String>) -> (Edge, u16) {
        let mut child = Command::new(path_of("CITADEL_WT_EDGE_BIN"))
            .env_clear()
            .envs(env)
            .env("RUST_LOG", "info")
            .stderr(Stdio::piped())
            .stdout(Stdio::null())
            .spawn()
            .expect("the edge starts");
        let stderr = child.stderr.take().unwrap();
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                if let Some(at) = line.split(READY).nth(1) {
                    let _ = tx.send(at.trim().to_string());
                }
            }
        });
        let edge = Edge(child);
        let addr = rx
            .recv_timeout(START_WITHIN)
            .expect("the edge bound its port");
        let port = addr.rsplit(':').next().unwrap().parse().unwrap();
        (edge, port)
    }

    #[ignore = "needs the edge binary and its fixture: CITADEL_WT_EDGE_BIN, CITADEL_WT_EDGE_FIXTURE"]
    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn the_unreliable_channel_crosses_the_real_edge() {
        let dir = std::env::temp_dir().join(format!("pair-edge-{}", std::process::id()));
        let fixture = fixture(&dir);
        let (_edge, port) = start(&fixture.env);
        let trust = WebTransportPathTrust::CertificateHashes(vec![fixture.hash]);
        let seats = fixture.seats.clone();
        let source: SeatSource = Arc::new(move |_nonce, side| {
            let url = format!("https://127.0.0.1:{port}/p/{}", seats[usize::from(side)]);
            (url, trust.clone())
        });
        let case = Case {
            refuse_opening: false,
            life: (600, 480),
            channels: 1,
        };
        let asked = run(case, source).await;
        let openings: usize = asked.iter().flatten().filter(|r| r.is_none()).count();
        assert_eq!(
            openings, 1,
            "one opening seat between the two ends: {asked:?}"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }
}
