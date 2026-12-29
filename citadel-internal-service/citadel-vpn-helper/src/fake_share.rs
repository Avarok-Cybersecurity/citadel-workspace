//! The machine an exit's tests change: what is there, as text, shared with the test so that it
//! outlives a helper that is killed. It decides nothing; the kernel's part is the root tests'.

use std::collections::{BTreeMap, BTreeSet};
use std::io;
use std::os::fd::OwnedFd;
use std::sync::{Arc, Mutex};

use citadel_tun::EgressPort;
use citadel_vpn::{Family, IfAddr, IpNet, Sysctl, UplinkRoute, V6Probe};

use crate::core::route::Row;
use crate::ports::Opened;
use crate::share_ports::{ShareMachine, ShareStore};

#[derive(Clone, Default)]
pub(crate) struct Ground {
    pub there: BTreeSet<String>,
    pub switches: BTreeMap<String, i64>,
    pub table: Option<String>,
    pub uplink: Option<String>,
    pub rows: Vec<Row>,
    pub file: Option<Vec<u8>>,
    pub forbids: bool,
    /// Changes left before every further one fails, as after a kill.
    pub left: Option<usize>,
    /// The change that fails.
    pub fails: Option<&'static str>,
    /// Whether the device was ever there without a table.
    pub bare: bool,
}

#[derive(Clone)]
pub(crate) struct FakeShare(pub Arc<Mutex<Ground>>);

impl FakeShare {
    pub fn new() -> Self {
        Self(Arc::new(Mutex::new(Ground {
            uplink: Some("wlan0".into()),
            ..Ground::default()
        })))
    }

    pub fn with<T>(&self, f: impl FnOnce(&mut Ground) -> T) -> T {
        f(&mut self.0.lock().unwrap())
    }

    /// Everything an exit may change.
    pub fn snapshot(&self) -> (BTreeSet<String>, BTreeMap<String, i64>, Option<String>) {
        self.with(|g| {
            let mut switches = g.switches.clone();
            switches.retain(|_, v| *v != 0);
            (g.there.clone(), switches, g.table.clone())
        })
    }

    fn change(&self, what: &'static str, f: impl FnOnce(&mut Ground)) -> io::Result<()> {
        self.with(|g| {
            if g.left == Some(0) || g.fails == Some(what) {
                return Err(io::Error::other(format!("{what} fails")));
            }
            g.left = g.left.map(|n| n - 1);
            f(g);
            g.bare |= g.there.contains("device") && g.table.is_none();
            Ok(())
        })
    }
}

impl EgressPort for FakeShare {
    fn probe_v6(&mut self, _: &str) -> io::Result<V6Probe> {
        unreachable!("no IPv6 is lent")
    }
    fn read(&mut self, s: &Sysctl) -> io::Result<i64> {
        self.with(|g| Ok(*g.switches.get(&format!("{s:?}")).unwrap_or(&0)))
    }
    fn write(&mut self, s: &Sysctl, value: i64) -> io::Result<()> {
        self.change("switch", |g| {
            let _ = g.switches.insert(format!("{s:?}"), value);
        })
    }
    fn check_table(&mut self, _: &str) -> io::Result<()> {
        Ok(())
    }
    fn install_table(&mut self, table: &str) -> io::Result<()> {
        self.change("table", |g| g.table = Some(table.into()))
    }
    fn refill_sets(&mut self, refill: &str) -> io::Result<()> {
        self.change("refill", |g| g.table = Some(refill.into()))
    }
    fn remove_table(&mut self) -> io::Result<()> {
        self.change("no table", |g| g.table = None)
    }
    fn has_table(&mut self) -> io::Result<bool> {
        Ok(self.with(|g| g.table.is_some()))
    }
    fn uplink_routes(&mut self, _: Family, _: &str) -> io::Result<Vec<UplinkRoute>> {
        Ok(vec![UplinkRoute {
            net: IpNet::new("0.0.0.0".parse().unwrap(), 0).unwrap(),
            via: Some("192.0.2.1".parse().unwrap()),
        }])
    }
    fn put_routes(&mut self, _: Family, uplink: &str, _: &[UplinkRoute]) -> io::Result<()> {
        let route = format!("routes by {uplink}");
        self.change("routes", |g| {
            g.there.retain(|t| !t.starts_with("routes"));
            g.there.insert(route);
        })
    }
    fn clear_routes(&mut self, _: Family) -> io::Result<()> {
        self.change("no routes", |g| {
            g.there.retain(|t| !t.starts_with("routes"))
        })
    }
    fn put_rule(&mut self, _: Family, _: &str) -> io::Result<()> {
        self.change("rule", |g| {
            let _ = g.there.insert("rule".into());
        })
    }
    fn has_rule(&mut self, _: Family, _: &str) -> io::Result<bool> {
        Ok(self.with(|g| g.there.contains("rule")))
    }
    fn remove_rule(&mut self, _: Family, _: &str) -> io::Result<()> {
        self.change("no rule", |g| {
            let _ = g.there.remove("rule");
        })
    }
}

impl ShareMachine for FakeShare {
    type Handover = OwnedFd;
    type Port = Self;
    fn port(&mut self) -> &mut Self {
        self
    }
    fn uplink(&mut self) -> io::Result<Option<String>> {
        Ok(self.with(|g| g.uplink.clone()))
    }
    fn rows(&mut self) -> io::Result<Vec<Row>> {
        Ok(self.with(|g| g.rows.clone()))
    }
    fn forwarding_forbidden(&mut self) -> io::Result<bool> {
        Ok(self.with(|g| g.forbids))
    }
    fn open_exit(&mut self, _: u16, _: &IfAddr) -> io::Result<Opened<OwnedFd>> {
        self.change("device", |g| {
            let _ = g.there.insert("device".into());
        })?;
        Ok(Opened {
            name: crate::core::share::EXIT_DEVICE.into(),
            handover: std::fs::File::open("/dev/null")?.into(),
        })
    }
    fn delete_exit(&mut self) -> io::Result<()> {
        self.change("no device", |g| {
            let _ = g.there.remove("device");
        })
    }
}

impl ShareStore for FakeShare {
    fn load(&mut self) -> io::Result<Option<Vec<u8>>> {
        Ok(self.with(|g| g.file.clone()))
    }
    fn save(&mut self, bytes: &[u8]) -> io::Result<()> {
        self.change("file", |g| g.file = Some(bytes.into()))
    }
    fn clear(&mut self) -> io::Result<()> {
        self.change("no file", |g| g.file = None)
    }
}
