//! macOS (06 §6.2): the utun through citadel_tun, addresses with `ifconfig`, routes with `route`,
//! the leak rules as a `pf` anchor, DNS in the dynamic store with `scutil`.

use std::io;
use std::net::{IpAddr, Ipv4Addr};
use std::os::fd::OwnedFd;

use citadel_tun::HelperDevice;

use crate::core::gone::{macos_address_gone, macos_route_gone};
use crate::core::journal::DnsBefore;
use crate::core::pf::{render, ANCHOR};
use crate::core::route::{Gateways, Route, Row};
use crate::core::rules::Rules;
use crate::os::cidr;
use crate::os::macos_dns::Dns;
use crate::os::parse::{netstat_default, pf_token};
use crate::os::parse_routes::netstat_rows;
use crate::os::tool::Tool;
use crate::ports::{Opened, Os};

pub struct MacOs {
    ifconfig: Tool,
    route: Tool,
    netstat: Tool,
    pfctl: Tool,
    dns: Dns,
    device: Option<HelperDevice>,
    /// pf's reference for our enable, released when the anchor is flushed.
    pf_token: Option<String>,
}

fn netmask(prefix: u8) -> String {
    let bits = u32::MAX
        .checked_shl(32 - u32::from(prefix.min(32)))
        .unwrap_or(0);
    Ipv4Addr::from(bits).to_string()
}

impl MacOs {
    pub fn new() -> io::Result<Self> {
        Ok(Self {
            ifconfig: Tool::find(&["/sbin/ifconfig"])?,
            route: Tool::find(&["/sbin/route"])?,
            netstat: Tool::find(&["/usr/sbin/netstat"])?,
            pfctl: Tool::find(&["/sbin/pfctl"])?,
            dns: Dns::new()?,
            device: None,
            pf_token: None,
        })
    }

    fn route(&mut self, verb: &str, route: &Route, gone: impl Fn(&str) -> bool) -> io::Result<()> {
        let (net, tail) = match route {
            Route::Tunnel { net, dev } | Route::OnLink { net, dev } => {
                (*net, vec!["-interface".to_owned(), dev.clone()])
            }
            Route::Exception { net, hop } => (*net, vec![hop.addr.to_string()]),
        };
        let fam = if net.addr().is_ipv4() {
            "-inet"
        } else {
            "-inet6"
        };
        let dest = cidr(net.addr(), net.prefix());
        let mut args = vec!["-n", verb, fam, dest.as_str()];
        args.extend(tail.iter().map(String::as_str));
        self.route.or_accept(&args, None, gone).map(drop)
    }
}

impl Os for MacOs {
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
        let a = addr.to_string();
        let (p, m) = (prefix.to_string(), netmask(prefix));
        let args: Vec<&str> = match addr {
            IpAddr::V4(_) => vec![dev, "inet", &a, &a, "netmask", &m, "alias"],
            IpAddr::V6(_) => vec![dev, "inet6", &a, "prefixlen", &p, "alias"],
        };
        self.ifconfig.ok(&args, None).map(drop)
    }

    fn remove_address(&mut self, dev: &str, addr: IpAddr, _prefix: u8) -> io::Result<()> {
        let a = addr.to_string();
        let fam = if addr.is_ipv4() { "inet" } else { "inet6" };
        self.ifconfig
            .or_accept(&[dev, fam, &a, "-alias"], None, |t| {
                macos_address_gone(dev, t)
            })
            .map(drop)
    }

    fn add_route(&mut self, route: &Route) -> io::Result<()> {
        self.route("add", route, |_| false)
    }

    /// Already gone: not in the table, or its utun closed and took the route with it.
    fn remove_route(&mut self, route: &Route) -> io::Result<()> {
        self.route("delete", route, |t| macos_route_gone(route, t))
    }

    fn gateways(&mut self) -> io::Result<Gateways> {
        let v4 = self.netstat.ok(&["-rn", "-f", "inet"], None)?.stdout;
        let v6 = self.netstat.ok(&["-rn", "-f", "inet6"], None)?.stdout;
        Ok(Gateways {
            v4: netstat_default(&v4),
            v6: netstat_default(&v6),
        })
    }

    fn routes(&mut self) -> io::Result<Vec<Row>> {
        let mut rows = Vec::new();
        for (family, v4) in [("inet", true), ("inet6", false)] {
            let text = self.netstat.ok(&["-rn", "-f", family], None)?.stdout;
            rows.extend(netstat_rows(&text, v4));
        }
        Ok(rows)
    }

    fn read_dns(&mut self, _dev: &str) -> io::Result<DnsBefore> {
        self.dns.read()
    }

    fn set_dns(&mut self, _dev: &str, resolvers: &[IpAddr], before: &DnsBefore) -> io::Result<()> {
        self.dns.set(resolvers, before)
    }

    fn restore_dns(&mut self, before: &DnsBefore) -> io::Result<()> {
        self.dns.restore(before)
    }

    fn install_rules(&mut self, rules: &Rules) -> io::Result<()> {
        let Some(anchor) = render(rules).map_err(io::Error::other)? else {
            return self.remove_rules();
        };
        self.pfctl.ok(&["-a", ANCHOR, "-f", "-"], Some(&anchor))?;
        if self.pf_token.is_none() {
            let out = self.pfctl.ok(&["-E"], None)?;
            let token = pf_token(&format!("{}{}", out.stderr, out.stdout))
                .ok_or_else(|| io::Error::other("pfctl -E gave no token"))?;
            self.pf_token = Some(token);
        }
        Ok(())
    }

    fn remove_rules(&mut self) -> io::Result<()> {
        self.pfctl
            .or_absent(&["-a", ANCHOR, "-F", "all"], None, &["No such file"])?;
        if let Some(token) = self.pf_token.take() {
            self.pfctl
                .or_absent(&["-X", &token], None, &["invalid token"])?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn netmasks() {
        assert_eq!(super::netmask(16), "255.255.0.0");
        assert_eq!(super::netmask(32), "255.255.255.255");
        assert_eq!(super::netmask(0), "0.0.0.0");
    }
}
