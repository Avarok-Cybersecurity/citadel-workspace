//! The real service and engine over a machine that is only recorded (feature `fake-os`, for the
//! agent's end-to-end tests): the device is one end of a socket pair, the other is the test's,
//! and every route, address, resolver and rule the engine sets is kept where the test reads it.
//! It admits any caller running as this user. Never shipped: see the feature's note.

use std::collections::BTreeSet;
use std::io;
use std::net::IpAddr;
use std::num::NonZeroU64;
use std::os::fd::OwnedFd;
use std::os::unix::net::UnixDatagram;
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, PoisonError};

use crate::core::journal::DnsBefore;
use crate::core::nft;
use crate::core::route::{Gateways, Hop, Route, Row};
use crate::core::rules::Rules;
use crate::engine::Engine;
use crate::os::journal_file::FileJournal;
use crate::ports::{Opened, Os};
use crate::server::lending::{Lending, NotHere};
use crate::server::peer::Ruling;
use crate::server::{listen, now, session};
use crate::service::Service;

/// What the engine has set on the recorded machine.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Recorded {
    pub device: Option<String>,
    pub addresses: BTreeSet<(String, IpAddr, u8)>,
    pub routes: Vec<Route>,
    pub dns: Vec<IpAddr>,
    /// The rendered rules in force: `None` is no rule, everything flows as before.
    pub rules: Option<String>,
}

/// The recorded machine, shared with the test, and the test's end of the device.
#[derive(Clone, Default)]
pub struct FakeMachine {
    recorded: Arc<Mutex<Recorded>>,
    far: Arc<Mutex<Option<UnixDatagram>>>,
    opened: Arc<AtomicUsize>,
}

impl FakeMachine {
    pub fn recorded(&self) -> Recorded {
        self.recorded
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }

    /// The machine's end of the device opened last, if one is open.
    pub fn device(&self) -> Option<UnixDatagram> {
        let far = self.far.lock().unwrap_or_else(PoisonError::into_inner);
        far.as_ref().and_then(|end| end.try_clone().ok())
    }

    /// How many devices were opened so far: each tunnel applied opens its own.
    pub fn opened(&self) -> usize {
        self.opened.load(Ordering::SeqCst)
    }

    fn with<T>(&self, change: impl FnOnce(&mut Recorded) -> T) -> T {
        change(&mut self.recorded.lock().unwrap_or_else(PoisonError::into_inner))
    }
}

/// A packet as the device carries it: on macOS behind the 4-byte family header utun adds.
pub fn framed(packet: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(packet.len() + 4);
    if cfg!(target_os = "macos") {
        let family: u32 = if packet.first().is_some_and(|b| b >> 4 == 6) {
            30
        } else {
            2
        };
        out.extend_from_slice(&family.to_be_bytes());
    }
    out.extend_from_slice(packet);
    out
}

/// The packet a device read carries.
pub fn unframed(read: &[u8]) -> &[u8] {
    if cfg!(target_os = "macos") {
        read.get(4..).unwrap_or_default()
    } else {
        read
    }
}

/// The `Os` over a [`FakeMachine`]. The helper's end of the device is what it holds open.
pub struct SocketOs {
    machine: FakeMachine,
    held: Option<(String, UnixDatagram)>,
}

impl SocketOs {
    pub fn new(machine: &FakeMachine) -> Self {
        Self {
            machine: machine.clone(),
            held: None,
        }
    }

    fn agent_end(&self, name: &str) -> io::Result<OwnedFd> {
        match &self.held {
            Some((held, end)) if held == name => Ok(end.try_clone()?.into()),
            _ => Err(io::Error::other("no such device")),
        }
    }
}

impl Os for SocketOs {
    type Handover = OwnedFd;

    fn open_device(&mut self, _mtu: u16) -> io::Result<Opened<OwnedFd>> {
        let (agent, machine) = UnixDatagram::pair()?;
        let name = "citvpn0".to_string();
        *self
            .machine
            .far
            .lock()
            .unwrap_or_else(PoisonError::into_inner) = Some(machine);
        self.held = Some((name.clone(), agent));
        self.machine.with(|m| m.device = Some(name.clone()));
        let _ = self.machine.opened.fetch_add(1, Ordering::SeqCst);
        let handover = self.agent_end(&name)?;
        Ok(Opened { name, handover })
    }

    fn handover(&mut self, name: &str) -> io::Result<OwnedFd> {
        self.agent_end(name)
    }

    fn close_device(&mut self, name: &str) -> io::Result<()> {
        if self.held.as_ref().is_some_and(|(held, _)| held == name) {
            self.held = None;
            self.machine.with(|m| {
                m.device = None;
                m.addresses.retain(|(dev, _, _)| dev != name);
                m.routes
                    .retain(|r| !matches!(r, Route::Tunnel { dev, .. } if dev == name));
            });
        }
        Ok(())
    }

    fn add_address(&mut self, dev: &str, addr: IpAddr, prefix: u8) -> io::Result<()> {
        self.machine
            .with(|m| m.addresses.insert((dev.into(), addr, prefix)));
        Ok(())
    }

    fn remove_address(&mut self, dev: &str, addr: IpAddr, prefix: u8) -> io::Result<()> {
        self.machine
            .with(|m| m.addresses.remove(&(dev.into(), addr, prefix)));
        Ok(())
    }

    fn add_route(&mut self, route: &Route) -> io::Result<()> {
        self.machine.with(|m| {
            if !m.routes.contains(route) {
                m.routes.push(route.clone());
            }
        });
        Ok(())
    }

    fn remove_route(&mut self, route: &Route) -> io::Result<()> {
        self.machine.with(|m| m.routes.retain(|r| r != route));
        Ok(())
    }

    fn gateways(&mut self) -> io::Result<Gateways> {
        Ok(Gateways {
            v4: Some(Hop {
                addr: IpAddr::from([192, 168, 1, 1]),
                dev: "en0".into(),
            }),
            v6: None,
        })
    }

    /// It is on no other network.
    fn routes(&mut self) -> io::Result<Vec<Row>> {
        Ok(vec![])
    }

    fn read_dns(&mut self, _dev: &str) -> io::Result<DnsBefore> {
        Ok(DnsBefore::Scutil {
            service: "fake".into(),
            servers: self.machine.with(|m| m.dns.clone()),
            search: vec![],
            domain: None,
        })
    }

    fn set_dns(&mut self, _dev: &str, resolvers: &[IpAddr], _: &DnsBefore) -> io::Result<()> {
        self.machine.with(|m| m.dns = resolvers.to_vec());
        Ok(())
    }

    fn restore_dns(&mut self, before: &DnsBefore) -> io::Result<()> {
        let DnsBefore::Scutil { servers, .. } = before else {
            return Err(io::Error::other("not the fake's"));
        };
        self.machine.with(|m| m.dns = servers.clone());
        Ok(())
    }

    fn install_rules(&mut self, rules: &Rules) -> io::Result<()> {
        let text = nft::render(rules, None).map_err(io::Error::other)?;
        self.machine.with(|m| m.rules = text);
        Ok(())
    }

    fn remove_rules(&mut self) -> io::Result<()> {
        self.machine.with(|m| m.rules = None);
        Ok(())
    }
}

/// Serves the helper on `socket` over `machine`, journalling in `journal_dir` (this user's alone),
/// until it fails. Any caller running as this user is admitted.
pub fn serve(socket: &Path, journal_dir: &Path, machine: &FakeMachine) -> io::Result<()> {
    let engine = Engine::new(SocketOs::new(machine), FileJournal::open(journal_dir)?);
    let mut service = Service::start(engine, NonZeroU64::new(30).expect("not zero"), now());
    let listener = listen::listener(socket)?;
    let me = nix::unistd::geteuid().as_raw();
    let admit = move |sock: &std::os::unix::net::UnixStream| {
        let uid = peer_uid(sock)?;
        Ok(Ruling {
            person: uid,
            who: format!("uid {uid}"),
            refused: (uid != me).then(|| ("it runs as another user".into(), None)),
        })
    };
    let mut lending = Lending::new(Box::new(NotHere));
    session::run(&mut service, &mut lending, &listener, &admit, journal_dir)
}

#[cfg(target_os = "linux")]
fn peer_uid(sock: &std::os::unix::net::UnixStream) -> io::Result<u32> {
    use nix::sys::socket::{getsockopt, sockopt::PeerCredentials};
    Ok(getsockopt(sock, PeerCredentials)
        .map_err(io::Error::from)?
        .uid())
}

#[cfg(not(target_os = "linux"))]
fn peer_uid(sock: &std::os::unix::net::UnixStream) -> io::Result<u32> {
    Ok(nix::unistd::getpeereid(sock)
        .map_err(io::Error::from)?
        .0
        .as_raw())
}
