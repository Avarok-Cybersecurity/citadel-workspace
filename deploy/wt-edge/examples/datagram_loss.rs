//! Early-session datagram loss through a relay's measurement session (`/probe`), with no settle.
//!
//!   cargo run --release --example datagram_loss -- <host> <size> [interval_ms] [seconds]
//!
//! Opens `https://<host>/probe` (the WebPKI roots, as a native client does), and from the moment
//! the session is ready sends numbered datagrams of `size` bytes every `interval_ms` for `seconds`,
//! counting which come back. It prints, per 100 ms of send time for the first 3 s, how many were
//! sent, refused locally (larger than the session's `max_datagram_size` at that instant), echoed
//! and lost, with that size; then the same for the rest of the run. An echo is a round trip, so a
//! loss is in either direction or at the edge (which drops an echo it cannot send).
//!
//! It only reads the probe, which the edge paces and closes on its own; keep runs short.

use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use wtransport::endpoint::ConnectOptions;
use wtransport::{ClientConfig, Endpoint};

const BUCKET: Duration = Duration::from_millis(100);
const EARLY: Duration = Duration::from_secs(3);
/// How long to keep listening for echoes after the last send.
const DRAIN: Duration = Duration::from_millis(1500);

#[derive(Clone, Copy, Default)]
struct Sent {
    at: Duration,
    refused: bool,
    max: usize,
    echoed: bool,
}

#[derive(Default)]
struct Row {
    sent: usize,
    refused: usize,
    echoed: usize,
    max_min: usize,
    max_max: usize,
}

impl Row {
    fn add(&mut self, s: &Sent) {
        if self.sent == 0 {
            self.max_min = s.max;
        }
        self.sent += 1;
        self.refused += usize::from(s.refused);
        self.echoed += usize::from(s.echoed);
        self.max_min = self.max_min.min(s.max);
        self.max_max = self.max_max.max(s.max);
    }
    fn lost(&self) -> usize {
        self.sent - self.refused - self.echoed
    }
    fn print(&self, label: &str) {
        let pct = |n: usize| 100.0 * n as f64 / self.sent.max(1) as f64;
        println!(
            "| {label} | {} | {} | {} | {} | {:.0}% | {}-{} |",
            self.sent,
            self.refused,
            self.echoed,
            self.lost(),
            pct(self.lost() + self.refused),
            self.max_min,
            self.max_max
        );
    }
}

fn tls() -> rustls::ClientConfig {
    let roots = rustls::RootCertStore {
        roots: webpki_roots::TLS_SERVER_ROOTS.to_vec(),
    };
    let provider = citadel_wt_edge::tls::post_quantum(&[
        rustls::NamedGroup::X25519MLKEM768,
        rustls::NamedGroup::X25519,
    ]);
    let mut config = rustls::ClientConfig::builder_with_provider(provider)
        .with_protocol_versions(&[&rustls::version::TLS13])
        .expect("TLS 1.3")
        .with_root_certificates(roots)
        .with_no_client_auth();
    config.alpn_protocols = vec![b"h3".to_vec()];
    config
}

fn arg<T: std::str::FromStr>(args: &[String], i: usize, name: &str, default: Option<T>) -> T {
    match args.get(i) {
        Some(v) => v
            .parse()
            .unwrap_or_else(|_| panic!("{name} is a number, not {v:?}")),
        None => default.unwrap_or_else(|| {
            panic!("usage: datagram_loss <host> <size> [interval_ms] [seconds]")
        }),
    }
}

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let host = args
        .first()
        .expect("usage: datagram_loss <host> <size>")
        .clone();
    let size: usize = arg(&args, 1, "size", None);
    let interval = Duration::from_millis(arg(&args, 2, "interval_ms", Some(10)));
    let seconds: u64 = arg(&args, 3, "seconds", Some(4));
    assert!(size >= 8, "size holds an 8-byte sequence number");
    let count = (Duration::from_secs(seconds).as_millis() / interval.as_millis().max(1)) as usize;

    let config = ClientConfig::builder()
        .with_bind_default()
        .with_custom_tls(tls())
        .build();
    let dialled = Instant::now();
    let conn = Endpoint::client(config)
        .expect("client endpoint")
        .connect(ConnectOptions::builder(format!("https://{host}/probe")).build())
        .await
        .expect("the probe session opens");
    let t0 = Instant::now();
    println!(
        "host={host} size={size} interval={interval:?} count={count} ready_in={:?} rtt={:?} max_datagram_at_ready={:?}",
        t0 - dialled,
        conn.rtt(),
        conn.max_datagram_size()
    );

    let log = Arc::new(Mutex::new(vec![Sent::default(); count]));
    let receiver = {
        let (conn, log) = (conn.clone(), log.clone());
        tokio::spawn(async move {
            while let Ok(d) = conn.receive_datagram().await {
                let p = d.payload();
                if p.len() >= 8 {
                    let seq = u64::from_be_bytes(p[..8].try_into().expect("8 bytes")) as usize;
                    if let Some(s) = log.lock().expect("log").get_mut(seq) {
                        s.echoed = true;
                    }
                }
            }
        })
    };

    let mut payload = vec![0u8; size];
    for (seq, i) in (0..count).zip(0u32..) {
        tokio::time::sleep_until((t0 + interval * i).into()).await;
        payload[..8].copy_from_slice(&(seq as u64).to_be_bytes());
        let max = conn.max_datagram_size().unwrap_or(0);
        let refused = conn.send_datagram(&payload).is_err();
        log.lock().expect("log")[seq] = Sent {
            at: t0.elapsed(),
            refused,
            max,
            echoed: false,
        };
    }
    tokio::time::sleep(DRAIN).await;
    conn.close(0u32.into(), b"");
    receiver.abort();

    let log = log.lock().expect("log");
    let buckets = (EARLY.as_millis() / BUCKET.as_millis()) as usize;
    let mut early: Vec<Row> = (0..buckets).map(|_| Row::default()).collect();
    let (mut first_second, mut steady) = (Row::default(), Row::default());
    for s in log.iter() {
        let b = (s.at.as_millis() / BUCKET.as_millis()) as usize;
        match early.get_mut(b) {
            Some(row) => row.add(s),
            None => steady.add(s),
        }
        if s.at < Duration::from_secs(1) {
            first_second.add(s);
        }
    }
    println!("| sent at (ms) | sent | refused | echoed | lost | loss | max_datagram |");
    println!("|---|---|---|---|---|---|---|");
    for (i, row) in early.iter().enumerate() {
        row.print(&format!("{}-{}", i * 100, (i + 1) * 100));
    }
    first_second.print("0-1000 total");
    steady.print(&format!("{}+ (steady)", EARLY.as_millis()));
}
