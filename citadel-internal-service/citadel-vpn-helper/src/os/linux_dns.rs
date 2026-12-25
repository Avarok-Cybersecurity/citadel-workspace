//! Linux DNS (06 §6.2): systemd-resolved where it runs, per link, so its settings die with the
//! device; else `/etc/resolv.conf`, replaced by rename with what it was in the journal. Which one
//! was used is in the journal, so restoring never guesses.

use std::fs;
use std::io::{self, Read};
use std::net::IpAddr;
use std::path::Path;

use crate::core::journal::{DnsBefore, ResolvConfBefore};
use crate::os::tool::Tool;

const RESOLV: &str = "/etc/resolv.conf";
const TMP: &str = "/etc/resolv.conf.citadel-vpn";
const RESOLVED_RUNNING: &str = "/run/systemd/resolve/io.systemd.Resolve";
const OURS: &str = "# Written by citadel-vpn-helper; put back when the VPN stops.\n";
const LINK_GONE: &[&str] = &[
    "Failed to resolve interface",
    "No such device",
    "Unknown interface",
];

pub struct Dns {
    resolvectl: Option<Tool>,
}

impl Dns {
    pub fn new() -> io::Result<Self> {
        let resolvectl = Tool::find(&["/usr/bin/resolvectl", "/bin/resolvectl"]).ok();
        Ok(Self { resolvectl })
    }

    fn resolved(&self) -> Option<&Tool> {
        self.resolvectl
            .as_ref()
            .filter(|_| Path::new(RESOLVED_RUNNING).exists())
    }

    pub fn read(&self, dev: &str) -> io::Result<DnsBefore> {
        if self.resolved().is_some() {
            return Ok(DnsBefore::Resolved {
                dev: dev.to_owned(),
            });
        }
        let before = match fs::symlink_metadata(RESOLV) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => ResolvConfBefore::Missing,
            Err(e) => return Err(e),
            Ok(m) if m.file_type().is_symlink() => {
                let target = fs::read_link(RESOLV)?;
                let target = target
                    .to_str()
                    .ok_or_else(|| io::Error::other("resolv.conf links to a non-UTF-8 path"))?;
                ResolvConfBefore::Link(target.to_owned())
            }
            Ok(_) => {
                let mut bytes = Vec::new();
                fs::File::open(RESOLV)?
                    .take(64 * 1024)
                    .read_to_end(&mut bytes)?;
                ResolvConfBefore::File(bytes)
            }
        };
        Ok(DnsBefore::ResolvConf(before))
    }

    pub fn set(&self, dev: &str, resolvers: &[IpAddr], before: &DnsBefore) -> io::Result<()> {
        match before {
            DnsBefore::Resolved { .. } => {
                let tool = self
                    .resolved()
                    .ok_or_else(|| io::Error::other("systemd-resolved stopped"))?;
                let servers: Vec<String> = resolvers.iter().map(IpAddr::to_string).collect();
                let mut args = vec!["dns", dev];
                args.extend(servers.iter().map(String::as_str));
                tool.ok(&args, None)?;
                tool.ok(&["domain", dev, "~."], None)?;
                tool.ok(&["default-route", dev, "true"], None).map(drop)
            }
            DnsBefore::ResolvConf(_) => {
                let mut text = OURS.to_owned();
                for r in resolvers {
                    text.push_str(&format!("nameserver {r}\n"));
                }
                replace_with(|tmp| fs::write(tmp, &text))
            }
            DnsBefore::Scutil { .. } => Err(io::Error::other("a macOS journal on Linux")),
        }
    }

    pub fn restore(&self, before: &DnsBefore) -> io::Result<()> {
        match before {
            DnsBefore::Resolved { dev } => match &self.resolvectl {
                Some(tool) => tool.or_absent(&["revert", dev], None, LINK_GONE).map(drop),
                None => Ok(()),
            },
            DnsBefore::ResolvConf(ResolvConfBefore::File(bytes)) => {
                replace_with(|tmp| fs::write(tmp, bytes))
            }
            DnsBefore::ResolvConf(ResolvConfBefore::Link(target)) => {
                replace_with(|tmp| std::os::unix::fs::symlink(target, tmp))
            }
            DnsBefore::ResolvConf(ResolvConfBefore::Missing) => {
                let ours = fs::read_to_string(RESOLV)
                    .map(|t| t.starts_with(OURS))
                    .unwrap_or(false);
                match ours {
                    true => fs::remove_file(RESOLV),
                    false => Ok(()),
                }
            }
            DnsBefore::Scutil { .. } => Err(io::Error::other("a macOS journal on Linux")),
        }
    }
}

/// Writes the temporary file with `write`, then renames it over resolv.conf.
fn replace_with(write: impl FnOnce(&Path) -> io::Result<()>) -> io::Result<()> {
    let tmp = Path::new(TMP);
    let _ = fs::remove_file(tmp);
    write(tmp)?;
    fs::rename(tmp, RESOLV)
}
