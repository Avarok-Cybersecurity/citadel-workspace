//! In-memory ports, for the journal and undo ordering tests only. Justified: the property under
//! test is the ORDER of journal writes against OS changes and what a restart undoes after a kill
//! at every point; a real machine cannot be killed at each of those points in a unit test. The
//! real ports run in the root CI job (tests/) on a real device, routes and firewall. The fake
//! keeps the kernel's one rule that matters: a device dies, with its addresses and routes, when
//! its last descriptor closes. The rules are rendered by the real renderer.

use std::cell::{Cell, RefCell};
use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::io;
use std::net::IpAddr;
use std::rc::Rc;

use crate::core::journal::DnsBefore;
use crate::core::nft;
use crate::core::route::{Gateways, Hop, Route};
use crate::core::rules::Rules;
use crate::ports::{Opened, Os};

pub use crate::fake_journal::FakeJournal;

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Machine {
    /// Open descriptors per device.
    pub devices: BTreeMap<String, u32>,
    pub addresses: BTreeSet<(String, IpAddr, u8)>,
    pub routes: HashSet<Route>,
    pub dns: Vec<IpAddr>,
    pub rules: Option<String>,
}

impl Machine {
    pub fn booted() -> Self {
        Self {
            dns: vec!["192.168.1.1".parse().unwrap()],
            ..Self::default()
        }
    }

    fn close_one(&mut self, name: &str) {
        let Some(n) = self.devices.get_mut(name) else {
            return;
        };
        *n -= 1;
        if *n == 0 {
            self.devices.remove(name);
            self.addresses.retain(|(d, _, _)| d != name);
            self.routes
                .retain(|r| !matches!(r, Route::Tunnel { dev, .. } if dev == name));
        }
    }
}

/// Shared between the fake ports and the test, so a "killed" helper's machine outlives it.
#[derive(Clone, Default)]
pub struct World {
    pub machine: Rc<RefCell<Machine>>,
    pub journal: Rc<RefCell<Option<Vec<u8>>>>,
    /// Mutations left before the process is killed (a panic the test catches).
    pub budget: Rc<Cell<Option<usize>>>,
    pub events: Rc<RefCell<Vec<String>>>,
    pub fail_on: Rc<RefCell<Option<&'static str>>>,
}

impl World {
    pub fn new() -> Self {
        let w = Self::default();
        *w.machine.borrow_mut() = Machine::booted();
        w
    }

    pub(crate) fn spend(&self, what: String) -> io::Result<()> {
        if let Some(n) = self.budget.get() {
            if n == 0 {
                panic!("killed before {what}");
            }
            self.budget.set(Some(n - 1));
        }
        if self.fail_on.borrow().is_some_and(|f| what.starts_with(f)) {
            return Err(io::Error::other(format!("{what} failed")));
        }
        self.events.borrow_mut().push(what);
        Ok(())
    }
}

/// The agent's descriptor: dropping it is the agent closing the device.
pub struct AgentFd {
    name: String,
    machine: Rc<RefCell<Machine>>,
}

impl Drop for AgentFd {
    fn drop(&mut self) {
        self.machine.borrow_mut().close_one(&self.name);
    }
}

pub struct FakeOs {
    pub world: World,
    /// Devices this process holds; the kernel closes them when it dies.
    held: Vec<String>,
}

impl FakeOs {
    pub fn new(world: &World) -> Self {
        Self {
            world: world.clone(),
            held: Vec::new(),
        }
    }

    fn agent_fd(&self, name: &str) -> AgentFd {
        *self
            .world
            .machine
            .borrow_mut()
            .devices
            .entry(name.into())
            .or_insert(0) += 1;
        AgentFd {
            name: name.into(),
            machine: self.world.machine.clone(),
        }
    }
}

impl Drop for FakeOs {
    fn drop(&mut self) {
        let mut m = self.world.machine.borrow_mut();
        for name in self.held.drain(..) {
            m.close_one(&name);
        }
    }
}

impl Os for FakeOs {
    type Handover = AgentFd;

    fn open_device(&mut self, _mtu: u16) -> io::Result<Opened<AgentFd>> {
        self.world.spend("open_device".into())?;
        let name = "citvpn0".to_string();
        *self
            .world
            .machine
            .borrow_mut()
            .devices
            .entry(name.clone())
            .or_insert(0) += 1;
        self.held.push(name.clone());
        let handover = self.agent_fd(&name);
        Ok(Opened { name, handover })
    }

    fn handover(&mut self, name: &str) -> io::Result<AgentFd> {
        Ok(self.agent_fd(name))
    }

    fn close_device(&mut self, name: &str) -> io::Result<()> {
        self.world.spend("close_device".into())?;
        if let Some(i) = self.held.iter().position(|h| h == name) {
            self.held.remove(i);
            self.world.machine.borrow_mut().close_one(name);
        }
        Ok(())
    }

    fn add_address(&mut self, dev: &str, addr: IpAddr, prefix: u8) -> io::Result<()> {
        self.world.spend(format!("add_address {addr}"))?;
        let mut m = self.world.machine.borrow_mut();
        if !m.devices.contains_key(dev) {
            return Err(io::Error::other("no such device"));
        }
        m.addresses.insert((dev.into(), addr, prefix));
        Ok(())
    }

    fn remove_address(&mut self, dev: &str, addr: IpAddr, prefix: u8) -> io::Result<()> {
        self.world.spend(format!("remove_address {addr}"))?;
        self.world
            .machine
            .borrow_mut()
            .addresses
            .remove(&(dev.into(), addr, prefix));
        Ok(())
    }

    fn add_route(&mut self, route: &Route) -> io::Result<()> {
        self.world.spend(format!("add_route {route:?}"))?;
        self.world.machine.borrow_mut().routes.insert(route.clone());
        Ok(())
    }

    fn remove_route(&mut self, route: &Route) -> io::Result<()> {
        self.world.spend(format!("remove_route {route:?}"))?;
        self.world.machine.borrow_mut().routes.remove(route);
        Ok(())
    }

    fn gateways(&mut self) -> io::Result<Gateways> {
        Ok(Gateways {
            v4: Some(Hop {
                addr: "192.168.1.1".parse().unwrap(),
                dev: "en0".into(),
            }),
            v6: None,
        })
    }

    fn read_dns(&mut self, _dev: &str) -> io::Result<DnsBefore> {
        Ok(DnsBefore::Scutil {
            service: "fake".into(),
            servers: self.world.machine.borrow().dns.clone(),
            search: vec![],
            domain: None,
        })
    }

    fn set_dns(&mut self, _dev: &str, resolvers: &[IpAddr], _b: &DnsBefore) -> io::Result<()> {
        self.world.spend("set_dns".into())?;
        self.world.machine.borrow_mut().dns = resolvers.to_vec();
        Ok(())
    }

    fn restore_dns(&mut self, before: &DnsBefore) -> io::Result<()> {
        self.world.spend("restore_dns".into())?;
        let DnsBefore::Scutil { servers, .. } = before else {
            return Err(io::Error::other("not the fake's"));
        };
        self.world.machine.borrow_mut().dns = servers.clone();
        Ok(())
    }

    fn install_rules(&mut self, rules: &Rules) -> io::Result<()> {
        self.world.spend("install_rules".into())?;
        let text = nft::render(rules).map_err(io::Error::other)?;
        self.world.machine.borrow_mut().rules = text;
        Ok(())
    }

    fn remove_rules(&mut self) -> io::Result<()> {
        self.world.spend("remove_rules".into())?;
        self.world.machine.borrow_mut().rules = None;
        Ok(())
    }
}
