//! An exit's egress (docs/plans/vpn/07-exit.md §7.1): forwarding for the gateway device and its
//! uplink in both families ([`crate::sysctl`]), and the NAT and egress table citadel_vpn's pure
//! `ruleset` renders. Rendering and the choice of switches stay pure; applying is I/O behind
//! [`EgressPort`], so the order, the exact restore and the refusals are tested with a fake port,
//! and the kernel is touched only by [`crate::NftEgress`].

use std::io;
use std::sync::{Arc, Mutex};

use citadel_vpn::{ruleset, ExitRules, RulesetError};

use crate::guard::OsGuard;
use crate::sysctl::{forwarding_plan, Sysctl, V6Probe, Want};
pub use crate::vet::vet_table;

#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash)]
pub enum Family {
    V4,
    V6,
}

/// The kernel operations an exit's egress needs, and nothing more.
pub trait EgressPort: Send + 'static {
    /// What the kernel offers for IPv6.
    fn probe_v6(&mut self, device: &str) -> io::Result<V6Probe>;
    /// Every device's name, for the per-device values a host-wide switch overwrites.
    fn devices(&mut self) -> io::Result<Vec<String>>;
    fn read(&mut self, sysctl: &Sysctl) -> io::Result<i64>;
    fn write(&mut self, sysctl: &Sysctl, value: i64) -> io::Result<()>;
    /// Asks the firewall's own checker to parse `table` without applying it.
    fn check_table(&mut self, table: &str) -> io::Result<()>;
    /// Installs `table`, replacing any table of the same name in one transaction.
    fn install_table(&mut self, table: &str) -> io::Result<()>;
    /// Removes the table whole.
    fn remove_table(&mut self) -> io::Result<()>;
}

#[derive(Debug)]
pub enum EgressError {
    Render(RulesetError),
    /// The text is not exactly one `table inet citadel_vpn` block of the renderer's shape.
    Malformed(&'static str),
    /// A v6 prefix on a host without IPv6.
    V6NotForwarded,
    /// A switch this exit set has changed behind it (writing `ip_forward` resets every
    /// per-device value).
    ForwardingReset(Sysctl),
    Io(io::Error),
}

impl std::fmt::Display for EgressError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            EgressError::V6NotForwarded => f.write_str(
                "the exit has a v6 prefix but this host has no IPv6 to forward it \
                 (no /proc/sys/net/ipv6): remove the v6 prefix or enable IPv6",
            ),
            other => write!(f, "{other:?}"),
        }
    }
}

impl std::error::Error for EgressError {}

impl From<io::Error> for EgressError {
    fn from(e: io::Error) -> Self {
        EgressError::Io(e)
    }
}

impl From<EgressError> for io::Error {
    fn from(e: EgressError) -> Self {
        match e {
            EgressError::Io(e) => e,
            other => io::Error::new(io::ErrorKind::InvalidInput, other.to_string()),
        }
    }
}

fn poisoned() -> io::Error {
    io::Error::other("egress port poisoned")
}

/// Vets `table`, has the firewall check it, then installs it.
pub fn apply_table(port: &mut impl EgressPort, table: &str) -> Result<(), EgressError> {
    vet_table(table)?;
    port.check_table(table)?;
    port.install_table(table)?;
    Ok(())
}

/// What an exit's egress needs to stay true; checked on the watch tick.
pub struct EgressWatch<P: EgressPort> {
    port: Arc<Mutex<P>>,
    wants: Vec<(Sysctl, Want)>,
}

impl<P: EgressPort> EgressWatch<P> {
    /// Every switch this exit relies on still has the value it set.
    pub fn check(&self) -> Result<(), EgressError> {
        let mut port = self.port.lock().map_err(|_| poisoned())?;
        for (sysctl, want) in &self.wants {
            if !want.holds(port.read(sysctl)?) {
                return Err(EgressError::ForwardingReset(sysctl.clone()));
            }
        }
        Ok(())
    }
}

/// Sets each switch the plan wants, recording the value it replaced. Before the host-wide v6
/// switch, which overwrites every device's own v6 value, each device's value is recorded too.
fn set_switches<P: EgressPort>(
    p: &mut P,
    plan: &[(Sysctl, Want)],
    changed: &mut Vec<(Sysctl, i64)>,
) -> Result<(), EgressError> {
    for (sysctl, want) in plan {
        let before = p.read(sysctl)?;
        let Some(value) = want.target(before) else {
            continue;
        };
        if *sysctl == Sysctl::AllForwardingV6 {
            for device in p.devices()? {
                let own = Sysctl::Forwarding {
                    family: Family::V6,
                    device,
                };
                let was = p.read(&own)?;
                changed.push((own, was));
            }
        }
        p.write(sysctl, value)?;
        changed.push((sysctl.clone(), before));
    }
    Ok(())
}

/// Puts back every recorded value, newest first, whether or not it looks changed.
fn restore<P: EgressPort>(p: &mut P, changed: Vec<(Sysctl, i64)>) -> io::Result<()> {
    let mut first = None;
    for (sysctl, before) in changed.into_iter().rev() {
        if let Err(e) = p.write(&sysctl, before) {
            first.get_or_insert(e);
        }
    }
    first.map_or(Ok(()), Err)
}

/// Turns forwarding on for `tun` and `uplink`, then installs the rendered table, and records the
/// undo on `guard`. Nothing is left half-applied: on an error, what this call changed is undone
/// before it returns.
pub fn add_egress<P: EgressPort>(
    guard: &mut OsGuard,
    rules: &ExitRules,
    tun: &str,
    uplink: &str,
    port: P,
) -> Result<EgressWatch<P>, EgressError> {
    let table = ruleset(rules, tun, uplink).map_err(EgressError::Render)?;
    vet_table(&table)?;
    let port = Arc::new(Mutex::new(port));
    let mut p = port.lock().map_err(|_| poisoned())?;
    let probe = if rules.v6_prefix.is_some() {
        p.probe_v6(tun)?
    } else {
        V6Probe {
            available: false,
            force_forwarding: false,
        }
    };
    let plan = forwarding_plan(rules, tun, uplink, probe)?;
    let mut changed = Vec::new();
    let result =
        set_switches(&mut *p, &plan, &mut changed).and_then(|()| apply_table(&mut *p, &table));
    drop(p);
    let installed = result.is_ok();
    let undo_port = port.clone();
    let undo = move || -> io::Result<()> {
        let mut p = undo_port.lock().map_err(|_| poisoned())?;
        let removed = if installed { p.remove_table() } else { Ok(()) };
        let restored = restore(&mut *p, changed);
        removed.and(restored)
    };
    match result {
        Ok(()) => {
            guard.push("exit egress", undo);
            Ok(EgressWatch { port, wants: plan })
        }
        Err(e) => {
            if let Err(undo_err) = undo() {
                log::error!(target: "citadel", "VPN: undoing a failed exit egress: {undo_err}");
            }
            Err(e)
        }
    }
}
