//! Wrappers that end the process at the k-th change: real death (SIGKILL), so the kernel closes
//! the device's descriptors as it would for a killed helper. Not abort: SIGABRT dumps core, and a
//! runner's crash collector spent seconds on each of the many deaths. Test code around the real
//! ports, not a stand-in for them.

use std::io;
use std::net::IpAddr;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;

use citadel_vpn_helper::core::journal::{DnsBefore, Journal};
use citadel_vpn_helper::core::record::Record;
use citadel_vpn_helper::core::route::{Gateways, Route, Row};
use citadel_vpn_helper::core::rules::Rules;
use citadel_vpn_helper::ports::{JournalStore, Opened, Os};

pub type Budget = Arc<AtomicUsize>;

pub fn budget(k: usize) -> Budget {
    Arc::new(AtomicUsize::new(k))
}

pub fn spend(b: &Budget) {
    match b.load(Ordering::SeqCst) {
        0 => die(),
        n => b.store(n - 1, Ordering::SeqCst),
    }
}

pub fn die() -> ! {
    let _ = std::process::Command::new("kill")
        .args(["-KILL", &std::process::id().to_string()])
        .status();
    std::process::abort()
}

pub struct Killing<O> {
    os: O,
    b: Budget,
}

impl<O> Killing<O> {
    pub fn new(os: O, b: Budget) -> Self {
        Self { os, b }
    }
}

impl<O: Os> Os for Killing<O> {
    type Handover = O::Handover;
    fn open_device(&mut self, mtu: u16) -> io::Result<Opened<O::Handover>> {
        spend(&self.b);
        self.os.open_device(mtu)
    }
    fn handover(&mut self, name: &str) -> io::Result<O::Handover> {
        self.os.handover(name)
    }
    fn close_device(&mut self, name: &str) -> io::Result<()> {
        spend(&self.b);
        self.os.close_device(name)
    }
    fn add_address(&mut self, d: &str, a: IpAddr, p: u8) -> io::Result<()> {
        spend(&self.b);
        self.os.add_address(d, a, p)
    }
    fn remove_address(&mut self, d: &str, a: IpAddr, p: u8) -> io::Result<()> {
        spend(&self.b);
        self.os.remove_address(d, a, p)
    }
    fn add_route(&mut self, r: &Route) -> io::Result<()> {
        spend(&self.b);
        self.os.add_route(r)
    }
    fn remove_route(&mut self, r: &Route) -> io::Result<()> {
        spend(&self.b);
        self.os.remove_route(r)
    }
    fn gateways(&mut self) -> io::Result<Gateways> {
        self.os.gateways()
    }
    fn routes(&mut self) -> io::Result<Vec<Row>> {
        self.os.routes()
    }
    fn read_dns(&mut self, d: &str) -> io::Result<DnsBefore> {
        self.os.read_dns(d)
    }
    fn set_dns(&mut self, d: &str, r: &[IpAddr], b: &DnsBefore) -> io::Result<()> {
        spend(&self.b);
        self.os.set_dns(d, r, b)
    }
    fn restore_dns(&mut self, b: &DnsBefore) -> io::Result<()> {
        spend(&self.b);
        self.os.restore_dns(b)
    }
    fn install_rules(&mut self, r: &Rules) -> io::Result<()> {
        spend(&self.b);
        self.os.install_rules(r)
    }
    fn remove_rules(&mut self) -> io::Result<()> {
        spend(&self.b);
        self.os.remove_rules()
    }
}

pub struct KillingJournal<J> {
    j: J,
    b: Budget,
}

impl<J> KillingJournal<J> {
    pub fn new(j: J, b: Budget) -> Self {
        Self { j, b }
    }
}

impl<J: JournalStore> JournalStore for KillingJournal<J> {
    fn load(&mut self) -> io::Result<Option<Vec<u8>>> {
        self.j.load()
    }

    fn record(&mut self) -> io::Result<Option<Vec<u8>>> {
        self.j.record()
    }
    fn keep(&mut self, record: &Record) -> io::Result<()> {
        self.j.keep(record)
    }
    fn save(&mut self, journal: &Journal) -> io::Result<()> {
        spend(&self.b);
        self.j.save(journal)
    }
    fn clear(&mut self) -> io::Result<()> {
        spend(&self.b);
        self.j.clear()
    }
}
