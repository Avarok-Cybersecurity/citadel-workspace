//! An exit's egress (docs/plans/vpn/07-exit.md §7.1): per-device forwarding for the gateway device
//! and its uplink in both families, routes of its own, and the NAT and egress table citadel_vpn's
//! pure `ruleset` renders ([`crate::egress_state`]). Rendering and the choice of switches stay pure; applying is I/O behind
//! [`EgressPort`], so the order, the exact restore and the refusals are tested with a fake port,
//! and the kernel is touched only by [`crate::NftEgress`].

use std::io;
use std::sync::{Arc, Mutex};

use citadel_vpn::{
    Begun, ExitRules, Family, OwnNetworks, RulesetError, Sysctl, UplinkRoute, V6NotForwarded,
    V6Probe,
};

use crate::egress_state::{undo_step, Egress};
use crate::guard::OsGuard;
pub use crate::vet::vet_table;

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
    /// Removes the table whole; done where it is gone already.
    fn remove_table(&mut self) -> io::Result<()>;
    fn has_table(&mut self) -> io::Result<bool>;
    /// The main table's default route by `uplink`, and those directly on it.
    fn uplink_routes(&mut self, family: Family, uplink: &str) -> io::Result<Vec<UplinkRoute>>;
    /// Fills the exit's own routing table with `routes` by `uplink`, and with a last one that
    /// leads nowhere, so that no packet falls through to the main table.
    fn put_routes(
        &mut self,
        family: Family,
        uplink: &str,
        routes: &[UplinkRoute],
    ) -> io::Result<()>;
    /// Empties that table; done where it is empty already.
    fn clear_routes(&mut self, family: Family) -> io::Result<()>;
    /// What arrives from `tun` looks in that table.
    fn put_rule(&mut self, family: Family, tun: &str) -> io::Result<()>;
    fn has_rule(&mut self, family: Family, tun: &str) -> io::Result<bool>;
    /// Done where the rule is gone already.
    fn remove_rule(&mut self, family: Family, tun: &str) -> io::Result<()>;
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
    /// The exit's table was removed behind it.
    TableGone,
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

impl From<V6NotForwarded> for EgressError {
    fn from(_: V6NotForwarded) -> Self {
        EgressError::V6NotForwarded
    }
}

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
    egress: Egress,
}

impl<P: EgressPort> EgressWatch<P> {
    /// [`Egress::check`].
    pub fn check(&self) -> Result<(), EgressError> {
        let mut port = self.port.lock().map_err(|_| poisoned())?;
        self.egress.check(&mut *port)
    }

    /// [`Egress::follow`].
    pub fn follow(&mut self, own: OwnNetworks) -> Result<(), EgressError> {
        let mut port = self.port.lock().map_err(|_| poisoned())?;
        self.egress.follow(&mut *port, own)
    }
}

/// Undoes every change of `begun`, newest first, whatever became of the others.
fn undo_all(port: &mut impl EgressPort, begun: &[Begun]) -> io::Result<()> {
    let mut first = None;
    for change in begun.iter().rev() {
        if let Err(e) = undo_step(port, change) {
            first.get_or_insert(e);
        }
    }
    first.map_or(Ok(()), Err)
}

/// Takes the steps of an exit's egress for `tun` and `uplink`, and records the undo on `guard`.
/// Nothing is left half-applied: on an error, what this call changed is undone before it returns.
pub fn add_egress<P: EgressPort>(
    guard: &mut OsGuard,
    rules: &ExitRules,
    own: OwnNetworks,
    ends: (&str, &str),
    mut port: P,
) -> Result<EgressWatch<P>, EgressError> {
    let mut egress = Egress::plan(&mut port, rules, own, ends)?;
    let mut taken = Vec::new();
    let result = egress.steps().into_iter().try_for_each(|step| {
        let Some(begun) = egress.begin(&mut port, step)? else {
            return Ok(());
        };
        taken.push(begun.clone());
        egress.take(&mut port, &begun)
    });
    // A switch only required is read here, with every other.
    if let Err(e) = result.and_then(|()| egress.check(&mut port)) {
        if let Err(undo_err) = undo_all(&mut port, &taken) {
            log::error!(target: "citadel", "VPN: undoing a failed exit egress: {undo_err}");
        }
        return Err(e);
    }
    let port = Arc::new(Mutex::new(port));
    let undo_port = port.clone();
    guard.push("exit egress", move || {
        let mut port = undo_port.lock().map_err(|_| poisoned())?;
        undo_all(&mut *port, &taken)
    });
    Ok(EgressWatch { port, egress })
}
