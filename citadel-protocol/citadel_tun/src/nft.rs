//! The Linux [`EgressPort`]: `nft` for the table, `/proc/sys/net` for the switches. Needs
//! CAP_NET_ADMIN, so it runs in a privileged process (an exit's helper), never in the process that
//! holds keys.

use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use citadel_vpn::ruleset::TABLE;

use crate::config::{check_name, Platform};
use crate::egress::{EgressPort, Family};
use crate::sysctl::{Sysctl, V6Probe};

/// The kernel's firewall and forwarding switches.
#[derive(Clone, Debug)]
pub struct NftEgress {
    /// The absolute path of the `nft` binary: named by the caller, never looked up on PATH.
    nft: PathBuf,
}

impl NftEgress {
    pub fn new(nft: PathBuf) -> io::Result<Self> {
        if !nft.is_absolute() {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "the nft path must be absolute",
            ));
        }
        Ok(Self { nft })
    }

    fn run(&self, args: &[&str], stdin: &str) -> io::Result<()> {
        let mut child = Command::new(&self.nft)
            .args(args)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()?;
        child
            .stdin
            .take()
            .ok_or_else(|| io::Error::other("nft stdin"))?
            .write_all(stdin.as_bytes())?;
        let out = child.wait_with_output()?;
        if out.status.success() {
            return Ok(());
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
    check_name(device, Platform::Linux)
        .map_err(|e| io::Error::new(io::ErrorKind::InvalidInput, format!("{e:?}")))?;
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
        Sysctl::AcceptRa { device } => format!("{SYS}/ipv6/conf/{}/accept_ra", checked(device)?),
    };
    Ok(PathBuf::from(p))
}

const SYS: &str = "/proc/sys/net";

impl EgressPort for NftEgress {
    fn probe_v6(&mut self, device: &str) -> io::Result<V6Probe> {
        let force = format!("{SYS}/ipv6/conf/{}/force_forwarding", checked(device)?);
        Ok(V6Probe {
            available: Path::new(&format!("{SYS}/ipv6")).exists(),
            force_forwarding: Path::new(&force).exists(),
        })
    }

    fn devices(&mut self) -> io::Result<Vec<String>> {
        let mut names = Vec::new();
        for entry in std::fs::read_dir(format!("{SYS}/ipv6/conf"))? {
            let name = entry?.file_name().to_string_lossy().into_owned();
            // `all` and `default` are not devices; names the rules could not hold are skipped.
            if name != "all" && name != "default" && check_name(&name, Platform::Linux).is_ok() {
                names.push(name);
            }
        }
        names.sort();
        Ok(names)
    }

    fn read(&mut self, sysctl: &Sysctl) -> io::Result<i64> {
        let p = path(sysctl)?;
        let value = std::fs::read_to_string(&p)?;
        value
            .trim()
            .parse()
            .map_err(|_| io::Error::other(format!("{} reads {:?}", p.display(), value.trim())))
    }

    // @human-review: the host-wide all.forwarding is written only for an IPv6 exit on a kernel
    // without force_forwarding, after accept_ra=2 on the uplink; every value is restored exactly.
    fn write(&mut self, sysctl: &Sysctl, value: i64) -> io::Result<()> {
        std::fs::write(path(sysctl)?, format!("{value}\n"))
    }

    fn check_table(&mut self, table: &str) -> io::Result<()> {
        self.run(&["-c", "-f", "-"], &Self::replacing(table))
    }

    fn install_table(&mut self, table: &str) -> io::Result<()> {
        self.run(&["-f", "-"], &Self::replacing(table))
    }

    fn remove_table(&mut self) -> io::Result<()> {
        self.run(&["-f", "-"], &format!("delete table inet {TABLE}\n"))
    }
}
