//! The helper's two kinds of I/O, as traits (SBIO): the machine it changes, and the file its
//! journal lives in. The engine is written against these; the OS modules implement them.

use std::io;
use std::net::IpAddr;

use crate::core::journal::{DnsBefore, Journal};
use crate::core::record::Record;
use crate::core::route::{Gateways, Route, Row};
use crate::core::rules::Rules;

/// A device the helper just opened.
pub struct Opened<H> {
    pub name: String,
    /// What goes to the agent: on Unix, a second descriptor of the device.
    pub handover: H,
}

/// The machine. Every `remove_*`/`restore_*` succeeds when there is nothing left to remove: undo
/// runs again after a crash, and again after that.
pub trait Os {
    type Handover;

    fn open_device(&mut self, mtu: u16) -> io::Result<Opened<Self::Handover>>;
    /// Another descriptor of the device this helper holds open.
    fn handover(&mut self, name: &str) -> io::Result<Self::Handover>;
    /// Lets go of the device. It disappears, with its addresses and routes, once the agent's
    /// descriptor closes too.
    fn close_device(&mut self, name: &str) -> io::Result<()>;
    fn add_address(&mut self, dev: &str, addr: IpAddr, prefix: u8) -> io::Result<()>;
    fn remove_address(&mut self, dev: &str, addr: IpAddr, prefix: u8) -> io::Result<()>;
    fn add_route(&mut self, route: &Route) -> io::Result<()>;
    fn remove_route(&mut self, route: &Route) -> io::Result<()>;
    fn gateways(&mut self) -> io::Result<Gateways>;
    /// Every other route of the machine's own table, loopback's left out.
    fn routes(&mut self) -> io::Result<Vec<Row>>;
    /// What `set_dns` would replace, for the journal, before anything changes.
    fn read_dns(&mut self, dev: &str) -> io::Result<DnsBefore>;
    fn set_dns(&mut self, dev: &str, resolvers: &[IpAddr], before: &DnsBefore) -> io::Result<()>;
    fn restore_dns(&mut self, before: &DnsBefore) -> io::Result<()>;
    /// Replaces the helper's whole table or anchor with these rules.
    fn install_rules(&mut self, rules: &Rules) -> io::Result<()>;
    /// Removes the helper's table or anchor, whatever it holds.
    fn remove_rules(&mut self) -> io::Result<()>;
}

/// What an OS port returns when a tool could not be started at all (missing, not executable):
/// it changed nothing, which a refusal by the tool does not promise.
#[derive(Debug)]
pub struct DidNotRun(pub String);

impl std::fmt::Display for DidNotRun {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{} could not be started", self.0)
    }
}

impl std::error::Error for DidNotRun {}

pub fn did_not_run(what: &str, kind: io::ErrorKind) -> io::Error {
    io::Error::new(kind, DidNotRun(what.to_owned()))
}

/// Whether `err` is a tool that could not be started.
pub fn is_did_not_run(err: &io::Error) -> bool {
    err.get_ref().is_some_and(|e| e.is::<DidNotRun>())
}

/// The journal's one file, replaced whole on every write.
pub trait JournalStore {
    fn load(&mut self) -> io::Result<Option<Vec<u8>>>;
    fn save(&mut self, journal: &Journal) -> io::Result<()>;
    fn clear(&mut self) -> io::Result<()>;
    /// The record beside the journal (core/record.rs), which `clear` leaves.
    fn record(&mut self) -> io::Result<Option<Vec<u8>>>;
    fn keep(&mut self, record: &Record) -> io::Result<()>;
}
