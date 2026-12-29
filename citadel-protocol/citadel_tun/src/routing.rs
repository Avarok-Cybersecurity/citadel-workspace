//! The exit's own routing table and the rule that leads to it (`citadel_vpn::egress_steps`), with
//! iproute2: run by absolute path, never looked up on PATH.

use std::io;
use std::path::Path;
use std::process::Command;

use citadel_vpn::{uplink_routes, Family, UplinkRoute, EXIT_ROUTES};

/// Where distributions install it.
const PLACES: [&str; 4] = ["/usr/sbin/ip", "/sbin/ip", "/usr/bin/ip", "/bin/ip"];

/// After every route copied from the uplink. One below the highest: `ip -6 route flush` leaves an
/// unreachable default with the highest metric there, as the kernel's own.
const LAST_METRIC: &str = "4294967294";

#[derive(Clone, Debug)]
pub(crate) struct Ip(&'static str);

fn flag(family: Family) -> &'static str {
    match family {
        Family::V4 => "-4",
        Family::V6 => "-6",
    }
}

impl Ip {
    pub fn find() -> io::Result<Self> {
        let found = PLACES.into_iter().find(|p| Path::new(p).exists());
        found.map(Self).ok_or_else(|| {
            io::Error::new(
                io::ErrorKind::NotFound,
                format!("none of {PLACES:?}: an exit needs iproute2"),
            )
        })
    }

    /// What it printed; a failure whose message holds one of `gone` is success.
    fn run(&self, family: Family, args: &[&str], gone: &[&str]) -> io::Result<String> {
        let out = Command::new(self.0)
            .arg(flag(family))
            .args(args)
            .env("LC_ALL", "C")
            .output()?;
        let said = String::from_utf8_lossy(&out.stderr);
        if out.status.success() || gone.iter().any(|g| said.contains(g)) {
            return Ok(String::from_utf8_lossy(&out.stdout).into_owned());
        }
        Err(io::Error::other(format!(
            "ip {args:?} failed: {}",
            said.trim()
        )))
    }

    pub fn uplink_routes(&self, family: Family, uplink: &str) -> io::Result<Vec<UplinkRoute>> {
        let shown = self.run(
            family,
            &["route", "show", "table", "main", "dev", uplink],
            &[],
        )?;
        Ok(uplink_routes(family, &shown))
    }

    pub fn put_routes(
        &self,
        family: Family,
        uplink: &str,
        routes: &[UplinkRoute],
    ) -> io::Result<()> {
        self.clear_routes(family)?;
        let table = EXIT_ROUTES.to_string();
        let last = [
            "route",
            "add",
            "unreachable",
            "default",
            "metric",
            LAST_METRIC,
            "table",
            &table,
        ];
        self.run(family, &last, &[])?;
        for route in routes {
            let net = format!("{}/{}", route.net.addr(), route.net.prefix());
            let via = route.via.map(|v| v.to_string());
            let mut args = vec!["route", "add", net.as_str()];
            if let Some(via) = &via {
                args.extend(["via", via.as_str()]);
            }
            args.extend(["dev", uplink, "table", table.as_str()]);
            if route.via.is_some() {
                // The router may be outside every network of the link, as some providers have it.
                args.push("onlink");
            }
            self.run(family, &args, &[])?;
        }
        Ok(())
    }

    pub fn clear_routes(&self, family: Family) -> io::Result<()> {
        let args = ["route", "flush", "table", &EXIT_ROUTES.to_string()];
        self.run(family, &args, &["FIB table does not exist"])
            .map(drop)
    }

    pub fn put_rule(&self, family: Family, tun: &str) -> io::Result<()> {
        let n = EXIT_ROUTES.to_string();
        let args = ["rule", "add", "pref", &n, "iif", tun, "lookup", &n];
        self.run(family, &args, &["File exists"]).map(drop)
    }

    pub fn has_rule(&self, family: Family, tun: &str) -> io::Result<bool> {
        let n = EXIT_ROUTES.to_string();
        let shown = self.run(family, &["rule", "show", "pref", &n], &[])?;
        let ours = ["iif", tun, "lookup", n.as_str()];
        Ok(shown.lines().any(|line| {
            let words: Vec<&str> = line
                .split_whitespace()
                .filter(|w| *w != "[detached]")
                .collect();
            words.ends_with(&ours)
        }))
    }

    pub fn remove_rule(&self, family: Family, tun: &str) -> io::Result<()> {
        let n = EXIT_ROUTES.to_string();
        let args = ["rule", "del", "pref", &n, "iif", tun, "lookup", &n];
        self.run(family, &args, &["No such file or directory"])
            .map(drop)
    }
}
