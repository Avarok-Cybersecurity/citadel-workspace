//! The member's machine: the shipped helper service over a recorded machine (the helper's
//! `fake-os`), in this process, and a watch over what the member's tunnel says and what the
//! machine has in force, sampled together.

use citadel_internal_service_test_common::stored_agent::StoredAgent;
use citadel_internal_service_types::vpn::VpnState;
use citadel_vpn_helper::server::fake_os::{framed, serve, FakeMachine};
use std::net::{IpAddr, Ipv4Addr};
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::time::Instant;

const SAMPLE_EVERY: Duration = Duration::from_millis(20);

/// The helper serving on `socket`, over `machine`.
pub struct Helper {
    pub socket: PathBuf,
    pub machine: FakeMachine,
    _dirs: (tempfile::TempDir, tempfile::TempDir),
}

/// The helper opens its socket to callers once it listens: a file that is only there refuses them.
fn listens(socket: &std::path::Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    std::fs::metadata(socket).is_ok_and(|file| file.permissions().mode() & 0o777 == 0o666)
}

/// A helper serving in a directory of this user's alone, once it listens.
pub fn helper() -> Helper {
    let (run, journal) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let socket = run.path().join("helper.sock");
    let machine = FakeMachine::default();
    let (s, j, m) = (
        socket.clone(),
        journal.path().to_path_buf(),
        machine.clone(),
    );
    std::thread::spawn(move || {
        let ended = serve(&s, &j, &m);
        panic!("the member's helper stopped serving: {ended:?}");
    });
    for _ in 0..200 {
        if listens(&socket) {
            break;
        }
        std::thread::sleep(Duration::from_millis(25));
    }
    assert!(listens(&socket), "the helper never listened");
    Helper {
        socket,
        machine,
        _dirs: (run, journal),
    }
}

impl Helper {
    /// The v4 address the tunnel's device was given, once it has one.
    pub fn device_v4(&self) -> Option<Ipv4Addr> {
        self.machine
            .recorded()
            .addresses
            .iter()
            .find_map(|(_, addr, _)| match addr {
                IpAddr::V4(v4) => Some(*v4),
                IpAddr::V6(_) => None,
            })
    }

    /// Waits until a tunnel applied after the first `opened` runs for session `cid` on `member`.
    /// Told by the device it opened: a tunnel can end and be up again between two samples.
    pub async fn runs_anew(&self, member: &StoredAgent, cid: u64, opened: usize) {
        let runs = async {
            while self.machine.opened() <= opened
                || member.vpn_tunnel_state_of(cid) != Some(VpnState::Connected)
            {
                tokio::time::sleep(SAMPLE_EVERY).await;
            }
        };
        tokio::time::timeout(crate::vpn_members::WITHIN, runs)
            .await
            .expect("the next tunnel runs");
    }

    /// `packet` sent by an application on the machine, into the tunnel's device.
    pub fn send(&self, packet: &[u8]) {
        let device = self.machine.device().expect("a device is open");
        device.send(&framed(packet)).expect("the device takes it");
    }
}

/// What the member's tunnel said, each change once, and how many samples found it running with
/// nothing in force on the machine: a moment its traffic could leave outside the tunnel.
#[derive(Clone, Default)]
pub struct Watch {
    pub states: Arc<Mutex<Vec<VpnState>>>,
    pub unblocked: Arc<AtomicUsize>,
}

impl Watch {
    /// Samples session `cid`'s tunnel on `member` and `machine` until the test ends.
    pub fn start(member: StoredAgent, cid: u64, machine: FakeMachine) -> Self {
        let watch = Self::default();
        let w = watch.clone();
        tokio::spawn(async move {
            loop {
                if let Some(state) = member.vpn_tunnel_state_of(cid) {
                    let mut states = w.states.lock().unwrap();
                    if states.last() != Some(&state) {
                        states.push(state);
                    }
                    let running = states.contains(&VpnState::Connected);
                    if running && machine.recorded().rules.is_none() {
                        w.unblocked.fetch_add(1, Ordering::Relaxed);
                    }
                }
                tokio::time::sleep(SAMPLE_EVERY).await;
            }
        });
        watch
    }

    /// Samples session `cid`'s tunnel on `member` alone, until the test ends.
    pub fn states(member: StoredAgent, cid: u64) -> Self {
        // A machine nothing is recorded of says nothing of what is in force.
        Self::start(member, cid, FakeMachine::default())
    }

    /// Waits until the states seen since `from` match `seen`, or panics with them after `within`.
    pub async fn until(
        &self,
        from: usize,
        within: Duration,
        seen: impl Fn(&[VpnState]) -> bool,
    ) -> Vec<VpnState> {
        let deadline = Instant::now() + within;
        loop {
            let states = self.states.lock().unwrap()[from..].to_vec();
            if seen(&states) {
                return states;
            }
            assert!(
                Instant::now() < deadline,
                "after {within:?}, only {states:?}"
            );
            tokio::time::sleep(SAMPLE_EVERY).await;
        }
    }

    pub fn seen(&self) -> usize {
        self.states.lock().unwrap().len()
    }
}
