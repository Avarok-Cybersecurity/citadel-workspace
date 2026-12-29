//! An exit's egress (docs/plans/vpn/07-exit.md §7.1): per-device forwarding for the gateway device
//! and its uplink in both families ([`crate::sysctl`]), and the NAT and egress table citadel_vpn's pure
//! `ruleset` renders. Rendering and the choice of switches stay pure; applying is I/O behind
//! [`EgressPort`], so the order, the exact restore and the refusals are tested with a fake port,
//! and the kernel is touched only by [`crate::NftEgress`].

use std::io;
use std::sync::{Arc, Mutex};

use citadel_vpn::{ruleset, ExitRules, OwnNetworks, RulesetError};

use crate::guard::OsGuard;
use crate::sysctl::{forwarding_plan, ForwardingPlan, Sysctl, V6Probe};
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
    fn read(&mut self, sysctl: &Sysctl) -> io::Result<i64>;
    /// Writes a per-device switch. A host-wide one is refused: that is set-up's.
    fn write(&mut self, sysctl: &Sysctl, value: i64) -> io::Result<()>;
    /// Asks the firewall's own checker to parse `table` without applying it.
    fn check_table(&mut self, table: &str) -> io::Result<()>;
    /// Installs `table`, replacing any table of the same name in one transaction.
    fn install_table(&mut self, table: &str) -> io::Result<()>;
    /// Refills the sets of the installed table with `refill`'s commands, in one transaction.
    fn refill_sets(&mut self, refill: &str) -> io::Result<()>;
    /// Removes the table whole.
    fn remove_table(&mut self) -> io::Result<()>;
}

#[derive(Debug)]
pub enum EgressError {
    Render(RulesetError),
    /// The text is not exactly one `table inet citadel_vpn` block of the renderer's shape.
    Malformed(&'static str),
    /// A v6 prefix on a host that will not forward v6 for the exit's devices.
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
                "the exit has a v6 prefix but this kernel will not forward v6 for its devices: it \
                 has no net.ipv6.conf.<device>.force_forwarding, and net.ipv6.conf.all.forwarding \
                 is 0. Set-up turns all.forwarding on (with accept_ra=2 on an uplink that takes \
                 router advertisements, and the table that forwards only the tunnel's v6), or \
                 remove the v6 prefix",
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
    plan: ForwardingPlan,
    /// The machine's own networks, as the installed table blocks them.
    own: OwnNetworks,
}

impl<P: EgressPort> EgressWatch<P> {
    /// Every switch this exit relies on still has the value it set.
    pub fn check(&self) -> Result<(), EgressError> {
        let mut port = self.port.lock().map_err(|_| poisoned())?;
        for sysctl in self.plan.all() {
            if port.read(sysctl)? != 1 {
                return Err(EgressError::ForwardingReset(sysctl.clone()));
            }
        }
        Ok(())
    }

    /// Has the installed table block `own`, if it blocks others now.
    pub fn follow(&mut self, own: OwnNetworks) -> Result<(), EgressError> {
        if own != self.own {
            let mut port = self.port.lock().map_err(|_| poisoned())?;
            port.refill_sets(&own.refill())?;
            self.own = own;
        }
        Ok(())
    }
}

/// Turns on each switch the plan sets, recording the value it replaced, after checking that each
/// one it requires is on.
fn set_switches<P: EgressPort>(
    p: &mut P,
    plan: &ForwardingPlan,
    changed: &mut Vec<(Sysctl, i64)>,
) -> Result<(), EgressError> {
    for sysctl in &plan.require {
        if p.read(sysctl)? != 1 {
            return Err(EgressError::V6NotForwarded);
        }
    }
    for sysctl in &plan.set {
        let before = p.read(sysctl)?;
        if before != 1 {
            p.write(sysctl, 1)?;
            changed.push((sysctl.clone(), before));
        }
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
    own: OwnNetworks,
    (tun, uplink): (&str, &str),
    port: P,
) -> Result<EgressWatch<P>, EgressError> {
    let table = ruleset(rules, &own, tun, uplink).map_err(EgressError::Render)?;
    vet_table(&table)?;
    let port = Arc::new(Mutex::new(port));
    let mut p = port.lock().map_err(|_| poisoned())?;
    let probe = if rules.v6_prefix.is_some() {
        p.probe_v6(tun)?
    } else {
        V6Probe {
            force_forwarding: false,
            all_forwarding: false,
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
            Ok(EgressWatch { port, plan, own })
        }
        Err(e) => {
            if let Err(undo_err) = undo() {
                log::error!(target: "citadel", "VPN: undoing a failed exit egress: {undo_err}");
            }
            Err(e)
        }
    }
}
