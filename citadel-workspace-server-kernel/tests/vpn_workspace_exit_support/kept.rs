//! An exit's connection records on its own disk, and what a test heard of them anywhere else: every
//! payload this process sealed to send, every line it logged, and the files beside the records.

use citadel_proto::test_hooks::sealing;
use citadel_sdk::vpn::citadel_vpn::Frame;
use citadel_sdk::vpn::Packet;
use std::io::Write;
use std::net::Ipv4Addr;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tracing_subscriber::fmt::MakeWriter;

const FOLDER: &str = "vpn-connection-records";

/// Where the agent on `store` keeps the records of account `cid`'s exit.
pub fn kept_by(store: &Path, cid: u64) -> PathBuf {
    store.join(FOLDER).join(cid.to_string())
}

/// Where a server with its data in `data_dir` keeps those of its own exit.
pub fn kept_by_server(data_dir: &Path) -> PathBuf {
    data_dir.join(FOLDER)
}

/// The one day file in `folder`, once it holds `records` connections.
pub async fn day_file(folder: &Path, records: usize) -> String {
    loop {
        for day in std::fs::read_dir(folder).into_iter().flatten().flatten() {
            let text = std::fs::read_to_string(day.path()).unwrap();
            if text.lines().count() >= 2 + records {
                return text;
            }
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}

/// A connection of a member, told from any other by where it goes and how much it sends.
#[derive(Clone, Copy)]
pub struct Connection {
    pub to: Ipv4Addr,
    pub port: u16,
    /// 6 or 17.
    pub protocol: u8,
    pub packets: usize,
}

/// As long as every packet of one is.
const PACKET: usize = 907;

impl Connection {
    /// One packet of it, as an application on the member's machine sends it.
    fn packet(&self, src: Ipv4Addr) -> Vec<u8> {
        let mut p = vec![b'.'; PACKET];
        p[..20].fill(0);
        p[0] = 0x45;
        p[2..4].copy_from_slice(&(PACKET as u16).to_be_bytes());
        p[8] = 64;
        p[9] = self.protocol;
        p[12..16].copy_from_slice(&src.octets());
        p[16..20].copy_from_slice(&self.to.octets());
        p[20..22].copy_from_slice(&40_000u16.to_be_bytes());
        p[22..24].copy_from_slice(&self.port.to_be_bytes());
        // A UDP length, or a TCP sequence number.
        p[24..26].copy_from_slice(&((PACKET - 20) as u16).to_be_bytes());
        p[32] = 0x50;
        p[33] = 0x10;
        p
    }

    /// The same, as the frame a member's tunnel sends.
    pub fn frame(&self, src: Ipv4Addr) -> Packet {
        let packet = self.packet(src);
        Packet(Frame::Packet(packet.into()).encode().as_ref().into())
    }

    fn bytes(&self) -> usize {
        self.packets * PACKET
    }

    /// Its record after the two times, where nothing came back.
    pub fn record(&self, member: u64) -> String {
        let protocol = if self.protocol == 6 { "tcp" } else { "udp" };
        let (to, port, bytes) = (self.to, self.port, self.bytes());
        format!("\t{member}\t{protocol}\t{to}\t{port}\t{bytes}\t0")
    }

    /// What tells of it: where it went, as text and as its bytes either way round, and how much
    /// it sent, as text and as a stored number.
    fn signs(&self) -> Vec<(&'static str, Vec<u8>)> {
        let octets = self.to.octets();
        let turned: Vec<u8> = octets.iter().rev().copied().collect();
        vec![
            ("its address", self.to.to_string().into_bytes()),
            ("its address as bytes", octets.to_vec()),
            ("its address as bytes, turned", turned),
            ("how much it sent", self.bytes().to_string().into_bytes()),
            (
                "how much it sent, stored",
                (self.bytes() as u64).to_le_bytes().to_vec(),
            ),
        ]
    }

    /// Panics where `said` tells of it. `whose` says what that is.
    pub fn is_not_in(&self, said: &[u8], whose: &str) {
        for (sign, bytes) in self.signs() {
            // A number inside a longer one is another number.
            let whole = |at: &usize| {
                let beside = [at.checked_sub(1), Some(at + bytes.len())];
                let digit = |at: usize| said.get(at).is_some_and(u8::is_ascii_digit);
                !bytes.iter().all(u8::is_ascii_digit) || !beside.into_iter().flatten().any(digit)
            };
            if let Some(at) = memchr::memmem::find_iter(said, &bytes).find(whole) {
                let near = &said[at.saturating_sub(120)..said.len().min(at + 120)];
                let near = String::from_utf8_lossy(near);
                panic!("{whose} tells of {}: {sign}: {near}", self.to);
            }
        }
    }
}

pub fn find(said: &[u8], what: &[u8]) -> Option<usize> {
    memchr::memmem::find(said, what)
}

/// Everything logged in this process, at every level.
#[derive(Clone, Default)]
struct Lines(Arc<Mutex<Vec<u8>>>);

impl Write for Lines {
    fn write(&mut self, line: &[u8]) -> std::io::Result<usize> {
        // `setup_log`'s panic hook says why a test failed here, and ends the process.
        if find(line, b"Panic occurred").is_some() {
            std::io::stderr().write_all(line)?;
        }
        self.0.lock().unwrap().extend_from_slice(line);
        Ok(line.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

impl<'a> MakeWriter<'a> for Lines {
    type Writer = Self;
    fn make_writer(&'a self) -> Self {
        self.clone()
    }
}

/// What left, or could be read, outside the records: from its start on.
pub struct Ears(Lines);

impl Ears {
    /// One a process.
    pub fn open() -> Self {
        let lines = Lines::default();
        tracing_subscriber::fmt()
            .with_max_level(tracing_subscriber::filter::LevelFilter::TRACE)
            .with_writer(lines.clone())
            .with_ansi(false)
            .without_time()
            .init();
        sealing::watch_sealed();
        Self(lines)
    }

    /// What was sealed to send so far that holds `what`.
    pub fn sent(&self, what: &[u8]) -> usize {
        let sealed = sealing::sealed();
        sealed.iter().filter(|it| find(it, what).is_some()).count()
    }

    pub fn logged(&self, what: &str) -> bool {
        find(&self.0 .0.lock().unwrap(), what.as_bytes()).is_some()
    }

    /// Panics where a log line or anything sealed to send tells of `connection`. The member's own
    /// packets do, on their way to the exit: each was sealed once and is left out, so one the exit
    /// sent on is counted here.
    pub fn heard_nothing_of(&self, connection: &Connection, src: Ipv4Addr) {
        // A copy: a panic is logged too, and would wait for the lock this held.
        let logged = self.0 .0.lock().unwrap().clone();
        connection.is_not_in(&logged, "a log line");
        let packet = connection.packet(src);
        let mut sent = 0;
        for payload in sealing::sealed() {
            let Some(at) = find(&payload, &packet) else {
                connection.is_not_in(&payload, "what was sent");
                continue;
            };
            sent += 1;
            connection.is_not_in(&payload[..at], "what was sent before a packet");
            connection.is_not_in(
                &payload[at + packet.len()..],
                "what was sent after a packet",
            );
        }
        assert_eq!(sent, connection.packets, "its packets go to the exit alone");
    }
}

/// Panics where a file under `folder`, other than in `records`, tells of `connection`; how many
/// files there are.
pub fn files_tell_nothing_of(connection: &Connection, folder: &Path, records: &Path) -> usize {
    let mut files = 0;
    for entry in std::fs::read_dir(folder).unwrap().flatten() {
        let path = entry.path();
        if path == records {
            continue;
        }
        if path.is_dir() {
            files += files_tell_nothing_of(connection, &path, records);
            continue;
        }
        let said = std::fs::read(&path).unwrap();
        connection.is_not_in(&said, &format!("the file {}", path.display()));
        files += 1;
    }
    files
}
