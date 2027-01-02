//! As killing.rs: the lender's real machine and file, ended at the k-th change.

use std::io;

use citadel_tun::EgressPort;
use citadel_vpn::{Family, IfAddr, Sysctl, UplinkRoute, V6Probe};
use citadel_vpn_helper::core::route::Row;
use citadel_vpn_helper::ports::Opened;
use citadel_vpn_helper::share_ports::{ShareMachine, ShareStore};

use super::killing::{spend, Budget};

pub struct KillingShare<T> {
    real: T,
    b: Budget,
}

impl<T> KillingShare<T> {
    pub fn new(real: T, b: Budget) -> Self {
        Self { real, b }
    }

    fn spending(&mut self) -> &mut T {
        spend(&self.b);
        &mut self.real
    }
}

impl<M: ShareMachine + Send + 'static> ShareMachine for KillingShare<M> {
    type Handover = M::Handover;
    type Port = Self;
    fn port(&mut self) -> &mut Self {
        self
    }
    fn uplink(&mut self) -> io::Result<Option<String>> {
        self.real.uplink()
    }
    fn rows(&mut self) -> io::Result<Vec<Row>> {
        self.real.rows()
    }
    fn forwarding_forbidden(&mut self) -> io::Result<bool> {
        self.real.forwarding_forbidden()
    }
    fn open_exit(&mut self, mtu: u16, address: &IfAddr) -> io::Result<Opened<M::Handover>> {
        self.spending().open_exit(mtu, address)
    }
    fn delete_exit(&mut self) -> io::Result<()> {
        self.spending().delete_exit()
    }
}

impl<M: ShareMachine + Send + 'static> EgressPort for KillingShare<M> {
    fn probe_v6(&mut self, device: &str) -> io::Result<V6Probe> {
        self.real.port().probe_v6(device)
    }
    fn read(&mut self, sysctl: &Sysctl) -> io::Result<i64> {
        self.real.port().read(sysctl)
    }
    fn write(&mut self, sysctl: &Sysctl, value: i64) -> io::Result<()> {
        self.spending().port().write(sysctl, value)
    }
    fn check_table(&mut self, table: &str) -> io::Result<()> {
        self.real.port().check_table(table)
    }
    fn install_table(&mut self, table: &str) -> io::Result<()> {
        self.spending().port().install_table(table)
    }
    fn refill_sets(&mut self, refill: &str) -> io::Result<()> {
        self.spending().port().refill_sets(refill)
    }
    fn remove_table(&mut self) -> io::Result<()> {
        self.spending().port().remove_table()
    }
    fn has_table(&mut self) -> io::Result<bool> {
        self.real.port().has_table()
    }
    fn uplink_routes(&mut self, family: Family, uplink: &str) -> io::Result<Vec<UplinkRoute>> {
        self.real.port().uplink_routes(family, uplink)
    }
    fn put_routes(&mut self, f: Family, uplink: &str, routes: &[UplinkRoute]) -> io::Result<()> {
        self.spending().port().put_routes(f, uplink, routes)
    }
    fn clear_routes(&mut self, family: Family) -> io::Result<()> {
        self.spending().port().clear_routes(family)
    }
    fn put_rule(&mut self, family: Family, tun: &str) -> io::Result<()> {
        self.spending().port().put_rule(family, tun)
    }
    fn has_rule(&mut self, family: Family, tun: &str) -> io::Result<bool> {
        self.real.port().has_rule(family, tun)
    }
    fn remove_rule(&mut self, family: Family, tun: &str) -> io::Result<()> {
        self.spending().port().remove_rule(family, tun)
    }
}

impl<S: ShareStore> ShareStore for KillingShare<S> {
    fn load(&mut self) -> io::Result<Option<Vec<u8>>> {
        self.real.load()
    }
    fn save(&mut self, bytes: &[u8]) -> io::Result<()> {
        self.spending().save(bytes)
    }
    fn clear(&mut self) -> io::Result<()> {
        self.spending().clear()
    }
}
