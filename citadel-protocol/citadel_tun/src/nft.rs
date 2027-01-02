//! The Linux [`EgressPort`]: `nft` for the table, `/proc/sys/net` for the switches. Needs
//! CAP_NET_ADMIN, so it runs in a privileged process (an exit's helper), never in the process that
//! holds keys.

use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use citadel_vpn::ruleset::TABLE;

use citadel_vpn::ruleset::uplink as name_ok;
use citadel_vpn::{Family, Sysctl, UplinkRoute, V6Probe};

use crate::egress::EgressPort;
use crate::routing::Ip;

/// The kernel's firewall and forwarding switches.
#[derive(Clone, Debug)]
pub struct NftEgress {
    /// The absolute path of the `nft` binary: named by the caller, never looked up on PATH.
    nft: PathBuf,
    ip: Ip,
}

impl NftEgress {
    pub fn new(nft: PathBuf) -> io::Result<Self> {
        if !nft.is_absolute() {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "the nft path must be absolute",
            ));
        }
        Ok(Self {
            nft,
            ip: Ip::find()?,
        })
    }

    /// What it printed.
    fn run(&self, args: &[&str], stdin: &str) -> io::Result<String> {
        let mut child = Command::new(&self.nft)
            .args(args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()?;
        child
            .stdin
            .take()
            .ok_or_else(|| io::Error::other("nft stdin"))?
            .write_all(stdin.as_bytes())?;
        let out = child.wait_with_output()?;
        if out.status.success() {
            return Ok(String::from_utf8_lossy(&out.stdout).into_owned());
        }
        Err(io::Error::other(format!(
            "nft {args:?} failed ({}): {}",
            out.status,
            String::from_utf8_lossy(&out.stderr).trim()
        )))
    }

    /// The table, preceded by the idiom that replaces a table of the same name in the same
    /// transaction (adding an existing table is a no-op; deleting it then frees the name).
    fn replacing(table: &str) -> String {
        format!("table inet {TABLE}\ndelete table inet {TABLE}\n{table}")
    }
}

fn checked(device: &str) -> io::Result<&str> {
    name_ok(device).map_err(|e| io::Error::new(io::ErrorKind::InvalidInput, format!("{e:?}")))?;
    Ok(device)
}

fn path(sysctl: &Sysctl) -> io::Result<PathBuf> {
    let p = match sysctl {
        Sysctl::Forwarding { family, device } => {
            let fam = match family {
                Family::V4 => "ipv4",
                Family::V6 => "ipv6",
            };
            format!("{SYS}/{fam}/conf/{}/forwarding", checked(device)?)
        }
        Sysctl::AllForwardingV6 => format!("{SYS}/ipv6/conf/all/forwarding"),
        Sysctl::ForceForwardingV6 { device } => {
            format!("{SYS}/ipv6/conf/{}/force_forwarding", checked(device)?)
        }
        Sysctl::AllForwardingV4 => format!("{SYS}/ipv4/conf/all/forwarding"),
        Sysctl::ReversePathV4 { device } => {
            format!("{SYS}/ipv4/conf/{}/rp_filter", checked(device)?)
        }
        Sysctl::AllReversePathV4 => format!("{SYS}/ipv4/conf/all/rp_filter"),
    };
    Ok(PathBuf::from(p))
}

const SYS: &str = "/proc/sys/net";

impl EgressPort for NftEgress {
    fn probe_v6(&mut self, device: &str) -> io::Result<V6Probe> {
        let force = format!("{SYS}/ipv6/conf/{}/force_forwarding", checked(device)?);
        let all =
            Path::new(&format!("{SYS}/ipv6")).exists() && self.read(&Sysctl::AllForwardingV6)? == 1;
        Ok(V6Probe {
            force_forwarding: Path::new(&force).exists(),
            all_forwarding: all,
        })
    }

    fn read(&mut self, sysctl: &Sysctl) -> io::Result<i64> {
        let p = path(sysctl)?;
        let value = std::fs::read_to_string(&p)?;
        value
            .trim()
            .parse()
            .map_err(|_| io::Error::other(format!("{} reads {:?}", p.display(), value.trim())))
    }

    // @human-review: per-device switches only. all.forwarding is set-up's (18-ipv6.md): it is
    // read and required here, and a write to it is refused.
    fn write(&mut self, sysctl: &Sysctl, value: i64) -> io::Result<()> {
        if !sysctl.per_device() {
            return Err(io::Error::new(
                io::ErrorKind::PermissionDenied,
                "a running exit never writes a host-wide switch",
            ));
        }
        std::fs::write(path(sysctl)?, format!("{value}\n"))
    }

    fn check_table(&mut self, table: &str) -> io::Result<()> {
        self.run(&["-c", "-f", "-"], &Self::replacing(table))
            .map(drop)
    }

    fn install_table(&mut self, table: &str) -> io::Result<()> {
        self.run(&["-f", "-"], &Self::replacing(table)).map(drop)
    }

    fn refill_sets(&mut self, refill: &str) -> io::Result<()> {
        self.run(&["-f", "-"], refill).map(drop)
    }

    fn remove_table(&mut self) -> io::Result<()> {
        self.run(&["-f", "-"], &Self::replacing("")).map(drop)
    }

    fn has_table(&mut self) -> io::Result<bool> {
        let tables = self.run(&["list", "tables"], "")?;
        let ours = format!("table inet {TABLE}");
        Ok(tables.lines().any(|line| line.trim() == ours))
    }

    fn uplink_routes(&mut self, family: Family, uplink: &str) -> io::Result<Vec<UplinkRoute>> {
        self.ip.uplink_routes(family, uplink)
    }

    fn put_routes(
        &mut self,
        family: Family,
        uplink: &str,
        routes: &[UplinkRoute],
    ) -> io::Result<()> {
        self.ip.put_routes(family, uplink, routes)
    }

    fn clear_routes(&mut self, family: Family) -> io::Result<()> {
        self.ip.clear_routes(family)
    }

    fn put_rule(&mut self, family: Family, tun: &str) -> io::Result<()> {
        self.ip.put_rule(family, tun)
    }

    fn has_rule(&mut self, family: Family, tun: &str) -> io::Result<bool> {
        self.ip.has_rule(family, tun)
    }

    fn remove_rule(&mut self, family: Family, tun: &str) -> io::Result<()> {
        self.ip.remove_rule(family, tun)
    }
}
