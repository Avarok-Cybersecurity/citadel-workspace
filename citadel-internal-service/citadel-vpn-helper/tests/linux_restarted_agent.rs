//! An agent that starts again while the machine is blocked (12 §12.3), on a real Linux as root.
//! It is a new process that knows only what the last one saved, and nobody answers for a name.
#![cfg(target_os = "linux")]

mod common;

use std::io::{BufRead, BufReader};
use std::net::{IpAddr, SocketAddr};
use std::os::fd::BorrowedFd;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use citadel_io::egress::{self, Egress, Made, Side, Use};
use citadel_io::tokio::io::{AsyncReadExt, AsyncWriteExt};
use citadel_vpn::OnAgentGone;
use citadel_vpn_helper::engine::Engine;
use citadel_vpn_helper::os::journal_file::FileJournal;
use citadel_vpn_helper::os::linux::LinuxOs;
use citadel_vpn_helper_client::own_sockets::{OwnSockets, Way};
use citadel_vpn_helper_client::restriction::Block;
use nix::unistd::{setresgid, Gid};

use common::*;

const SERVER: &str = "10.200.0.99:7000";
const NAME: &str = "server.invalid";
/// The agent's own bound on one dial, its lookup included.
const DIAL: Duration = Duration::from_secs(4);

/// The agent's way out, as `kernel/vpn/own_connections` installs it.
struct Own(OwnSockets<Option<Use>>);

impl Egress for Own {
    fn side(&self, _what: Option<Use>) -> Side {
        Side::Outside
    }

    fn making(&self, _side: Side, make: &mut dyn FnMut()) -> std::io::Result<()> {
        self.0.making(Way::Outside, make)
    }

    fn made(&self, socket: BorrowedFd<'_>, made: Made) -> std::io::Result<()> {
        let way = Way::Outside;
        self.0.made(socket, made.what, way, || way)
    }

    fn hides_address_of(&self, _session_cid: u64) -> bool {
        false
    }

    fn offers(&self, _what: Option<Use>, _address: IpAddr) -> bool {
        true
    }

    fn restricted(&self) -> bool {
        self.0.restricted()
    }
}

async fn dial() -> std::io::Result<()> {
    let found = egress::lookup_host_port(NAME, 7000).await?;
    let mut server = egress::connect(found[0]).await?;
    server.write_all(b"hello").await?;
    let mut back = [0u8; 5];
    server.read_exact(&mut back).await?;
    assert_eq!(&back, b"hello");
    Ok(())
}

async fn reaches_its_server() -> bool {
    matches!(
        citadel_io::tokio::time::timeout(DIAL, dial()).await,
        Ok(Ok(()))
    )
}

fn in_the_agents_group() {
    let root = Gid::from_raw(0);
    setresgid(root, root, Gid::from_raw(AGENT_GROUP)).unwrap();
}

fn restarted() {
    in_the_agents_group();
    let own = OwnSockets::default();
    let end = Instant::now() + Duration::from_secs(30);
    own.blocked(Block::Until(end));
    // Its first try at a tunnel is refused, and the block is still on.
    own.turn_on(|_| Way::Outside).unwrap();
    own.tunnel_refused();
    egress::install(Box::new(Own(own))).unwrap();
    let there: SocketAddr = SERVER.parse().unwrap();
    let runtime = citadel_io::tokio::runtime::Runtime::new().unwrap();
    runtime.block_on(async {
        assert!(!reaches_its_server().await, "with nothing saved");
        egress::remember(NAME, 7000, vec![there]);
        assert!(reaches_its_server().await, "at the saved address");
        let ordinary = citadel_io::tokio::net::TcpStream::connect(there);
        let ordinary = citadel_io::tokio::time::timeout(DIAL, ordinary).await;
        assert!(!matches!(ordinary, Ok(Ok(_))), "another program's");
        assert_eq!(egress::outside(NAME, 7000), None, "and saves nothing");
    });
    // A lookup still waiting for the resolver ends with the process.
    std::process::exit(0);
}

fn agent_that_goes_away() {
    in_the_agents_group();
    let mut helper = Engine::new(
        LinuxOs::new(Some(AGENT_GROUP)).unwrap(),
        FileJournal::open(std::path::Path::new(JOURNAL)).unwrap(),
    );
    let up = helper.apply(plan(OnAgentGone::Hold)).unwrap();
    drop(up);
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH);
    helper.agent_gone(now.unwrap().as_secs()).unwrap();
    let again = Command::new(std::env::current_exe().unwrap())
        .args(["--ignored", "--exact", "child", "--nocapture"])
        .env("CVH_ROLE", "restarted")
        .status()
        .unwrap();
    assert!(again.success(), "the agent that started again");
    helper.stop().unwrap();
    println!("CVH DONE");
}

#[test]
#[ignore]
fn child() {
    match std::env::var("CVH_ROLE").as_deref() {
        Ok("restarted") => restarted(),
        Ok(_) => agent_that_goes_away(),
        Err(_) => {}
    }
}

#[test]
#[ignore]
fn an_agent_that_starts_again_during_a_block_reaches_its_server_at_the_saved_address() {
    setup();
    let echo = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/common/echo.py");
    let mut echo = Running(
        Command::new("ip")
            .args(["netns", "exec", NET, "python3", echo, "tcp:7000"])
            .stdout(Stdio::piped())
            .spawn()
            .unwrap(),
    );
    let mut up = String::new();
    let said = echo.0.stdout.take().unwrap();
    BufReader::new(said).read_line(&mut up).unwrap();
    assert_eq!(up.trim(), "up");
    let mut agent = child::spawn("first", OnAgentGone::Hold);
    assert_eq!(agent.line(), "DONE");
    agent.wait();
    drop(echo);
    teardown();
}
