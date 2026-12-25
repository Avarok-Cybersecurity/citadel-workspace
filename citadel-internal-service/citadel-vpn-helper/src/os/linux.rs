//! Linux (06 §6.2): the device through citadel_tun, addresses and routes with `ip`, the leak
//! rules as the helper's own nftables table, DNS through systemd-resolved or resolv.conf.

use std::io;
use std::net::IpAddr;
use std::os::fd::OwnedFd;

use citadel_tun::HelperDevice;

use crate::core::journal::DnsBefore;
use crate::core::nft::{render, CLIENT_TABLE};
use crate::core::route::{Gateways, Route};
use crate::core::rules::Rules;
use crate::os::cidr;
use crate::os::linux_dns::Dns;
use crate::os::parse::ip_default;
use crate::os::tool::Tool;
use crate::ports::{Opened, Os};

/// The metric of an exception route: a route of the helper's own, never the system's.
const EXCEPTION_METRIC: &str = "4242";
const GONE: &[&str] = &[
    "Cannot find device",
    "No such device",
    "No such process",
    "Cannot assign requested address",
];

pub struct LinuxOs {
    ip: Tool,
    nft: Tool,
    dns: Dns,
    device: Option<HelperDevice>,
}

fn family(addr: IpAddr) -> &'static str {
    if addr.is_ipv4() {
        "-4"
    } else {
        "-6"
    }
}

impl LinuxOs {
    pub fn new() -> io::Result<Self> {
        Ok(Self {
            ip: Tool::find(&["/usr/sbin/ip", "/sbin/ip", "/usr/bin/ip", "/bin/ip"])?,
            nft: Tool::find(&["/usr/sbin/nft", "/sbin/nft", "/usr/bin/nft"])?,
            dns: Dns::new()?,
            device: None,
        })
    }

    fn route_args(route: &Route) -> (String, Vec<String>) {
        match route {
            Route::Tunnel { net, dev } => (
                cidr(net.addr(), net.prefix()),
                vec!["dev".into(), dev.clone()],
            ),
            Route::Exception { net, hop } => (
                cidr(net.addr(), net.prefix()),
                vec![
                    "via".into(),
                    hop.addr.to_string(),
                    "dev".into(),
                    hop.dev.clone(),
                    "metric".into(),
                    EXCEPTION_METRIC.into(),
                ],
            ),
        }
    }

    fn route(&mut self, verb: &str, route: &Route, absent: &[&str]) -> io::Result<()> {
        let net = match route {
            Route::Tunnel { net, .. } | Route::Exception { net, .. } => *net,
        };
        let (dest, rest) = Self::route_args(route);
        let mut args = vec![family(net.addr()), "route", verb, dest.as_str()];
        args.extend(rest.iter().map(String::as_str));
        self.ip.or_absent(&args, None, absent).map(drop)
    }

    fn replace_table(&self, table: &str) -> io::Result<()> {
        let script =
            format!("table inet {CLIENT_TABLE}\ndelete table inet {CLIENT_TABLE}\n{table}");
        self.nft.ok(&["-f", "-"], Some(&script)).map(drop)
    }
}

impl Os for LinuxOs {
    type Handover = OwnedFd;

    fn open_device(&mut self, mtu: u16) -> io::Result<Opened<OwnedFd>> {
        let dev = HelperDevice::open(mtu)?;
        let opened = Opened {
            name: dev.name().to_owned(),
            handover: dev.handover()?,
        };
        self.device = Some(dev);
        Ok(opened)
    }

    fn handover(&mut self, name: &str) -> io::Result<OwnedFd> {
        match &self.device {
            Some(d) if d.name() == name => d.handover(),
            _ => Err(io::Error::other("the helper does not hold that device")),
        }
    }

    fn close_device(&mut self, _name: &str) -> io::Result<()> {
        self.device = None;
        Ok(())
    }

    fn add_address(&mut self, dev: &str, addr: IpAddr, prefix: u8) -> io::Result<()> {
        let c = cidr(addr, prefix);
        let mut args = vec![family(addr), "addr", "add", c.as_str(), "dev", dev];
        if addr.is_ipv6() {
            args.push("nodad");
        }
        self.ip.ok(&args, None).map(drop)
    }

    fn remove_address(&mut self, dev: &str, addr: IpAddr, prefix: u8) -> io::Result<()> {
        let c = cidr(addr, prefix);
        let args = [family(addr), "addr", "del", c.as_str(), "dev", dev];
        self.ip.or_absent(&args, None, GONE).map(drop)
    }

    fn add_route(&mut self, route: &Route) -> io::Result<()> {
        self.route("add", route, &[])
    }

    fn remove_route(&mut self, route: &Route) -> io::Result<()> {
        self.route("del", route, GONE)
    }

    fn gateways(&mut self) -> io::Result<Gateways> {
        let v4 = self
            .ip
            .ok(&["-4", "route", "show", "default"], None)?
            .stdout;
        let v6 = self
            .ip
            .ok(&["-6", "route", "show", "default"], None)?
            .stdout;
        Ok(Gateways {
            v4: ip_default(&v4),
            v6: ip_default(&v6),
        })
    }

    fn read_dns(&mut self, dev: &str) -> io::Result<DnsBefore> {
        self.dns.read(dev)
    }

    fn set_dns(&mut self, dev: &str, resolvers: &[IpAddr], before: &DnsBefore) -> io::Result<()> {
        self.dns.set(dev, resolvers, before)
    }

    fn restore_dns(&mut self, before: &DnsBefore) -> io::Result<()> {
        self.dns.restore(before)
    }

    fn install_rules(&mut self, rules: &Rules) -> io::Result<()> {
        match render(rules).map_err(io::Error::other)? {
            Some(table) => self.replace_table(&table),
            None => self.remove_rules(),
        }
    }

    fn remove_rules(&mut self) -> io::Result<()> {
        self.replace_table("")
    }
}
