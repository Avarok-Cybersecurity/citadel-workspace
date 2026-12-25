//! macOS DNS (06 §6.2): the primary service's entry in the dynamic store (`State:`), which is
//! not persistent: a reboot drops it. What it held is journalled and written back exactly.

use std::io;
use std::net::IpAddr;

use crate::core::journal::DnsBefore;
use crate::os::parse::{scutil_dict, token_ok};
use crate::os::tool::Tool;

pub struct Dns {
    scutil: Tool,
    dscacheutil: Tool,
}

fn key(service: &str) -> String {
    format!("State:/Network/Service/{service}/DNS")
}

impl Dns {
    pub fn new() -> io::Result<Self> {
        Ok(Self {
            scutil: Tool::find(&["/usr/sbin/scutil"])?,
            dscacheutil: Tool::find(&["/usr/bin/dscacheutil"])?,
        })
    }

    fn show(&self, what: &str) -> io::Result<std::collections::BTreeMap<String, Vec<String>>> {
        let out = self.scutil.ok(&[], Some(&format!("show {what}\n")))?;
        Ok(scutil_dict(&out.stdout))
    }

    pub fn read(&self) -> io::Result<DnsBefore> {
        let global = self.show("State:/Network/Global/IPv4")?;
        let service = global
            .get("PrimaryService")
            .and_then(|v| v.first())
            .filter(|s| token_ok(s, b"-"))
            .ok_or_else(|| io::Error::other("no primary network service"))?
            .clone();
        let dns = self.show(&key(&service))?;
        let list = |k: &str| dns.get(k).cloned().unwrap_or_default();
        let servers = list("ServerAddresses")
            .iter()
            .filter_map(|s| s.parse().ok())
            .collect();
        let search = list("SearchDomains")
            .into_iter()
            .filter(|d| token_ok(d, b".-"))
            .collect();
        let domain = list("DomainName").into_iter().find(|d| token_ok(d, b".-"));
        Ok(DnsBefore::Scutil {
            service,
            servers,
            search,
            domain,
        })
    }

    fn write(
        &self,
        service: &str,
        servers: &[IpAddr],
        search: &[String],
        domain: Option<&str>,
    ) -> io::Result<()> {
        if !token_ok(service, b"-") || !search.iter().all(|d| token_ok(d, b".-")) {
            return Err(io::Error::other(
                "a DNS entry that is not names and addresses",
            ));
        }
        let mut script = String::from("d.init\n");
        if !servers.is_empty() {
            let list: Vec<String> = servers.iter().map(IpAddr::to_string).collect();
            script.push_str(&format!("d.add ServerAddresses * {}\n", list.join(" ")));
        }
        if !search.is_empty() {
            script.push_str(&format!("d.add SearchDomains * {}\n", search.join(" ")));
        }
        if let Some(d) = domain.filter(|d| token_ok(d, b".-")) {
            script.push_str(&format!("d.add DomainName {d}\n"));
        }
        script.push_str(&format!("set {}\n", key(service)));
        self.scutil.ok(&[], Some(&script))?;
        self.dscacheutil.ok(&["-flushcache"], None).map(drop)
    }

    pub fn set(&self, resolvers: &[IpAddr], before: &DnsBefore) -> io::Result<()> {
        let DnsBefore::Scutil { service, .. } = before else {
            return Err(io::Error::other("a Linux journal on macOS"));
        };
        self.write(service, resolvers, &[], None)
    }

    pub fn restore(&self, before: &DnsBefore) -> io::Result<()> {
        let DnsBefore::Scutil {
            service,
            servers,
            search,
            domain,
        } = before
        else {
            return Err(io::Error::other("a Linux journal on macOS"));
        };
        if servers.is_empty() && search.is_empty() && domain.is_none() {
            self.scutil
                .ok(&[], Some(&format!("remove {}\n", key(service))))?;
            return self.dscacheutil.ok(&["-flushcache"], None).map(drop);
        }
        self.write(service, servers, search, domain.as_deref())
    }
}
