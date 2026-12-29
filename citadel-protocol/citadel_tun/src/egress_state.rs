//! The steps of an exit's egress taken on a machine ([`EgressPort`]), undone, and kept true while
//! the exit runs. One implementation for whoever keeps the record of them: a root process in
//! memory ([`crate::add_egress`]), the helper of an agent without privilege in its journal.

use std::io;

use citadel_vpn::{
    egress_steps, families, forwarding_plan, ruleset_closing, Begun, EgressStep, ExitRules, Family,
    ForwardingPlan, OwnNetworks, Switch, Switched, Sysctl, UplinkRoute, V6Probe,
};

use crate::egress::{apply_table, EgressError, EgressPort};
use crate::vet::vet_table;

/// An egress worked out for one uplink, and what it needs to stay true.
#[derive(Clone, Debug)]
pub struct Egress {
    table: String,
    tun: String,
    uplink: String,
    plan: ForwardingPlan,
    steps: Vec<EgressStep>,
    families: Vec<Family>,
    /// The machine's own networks, as the installed table blocks them.
    own: OwnNetworks,
    /// The host-wide IPv4 switch as it was: whoever writes it resets every device's.
    host_v4: i64,
    /// The routes last copied.
    routes: Vec<(Family, Vec<UplinkRoute>)>,
}

impl Egress {
    /// Reads what the kernel offers and renders the table. Changes nothing.
    pub fn plan(
        port: &mut impl EgressPort,
        rules: &ExitRules,
        own: OwnNetworks,
        (tun, uplink): (&str, &str),
    ) -> Result<Self, EgressError> {
        // The names are checked before the machine is asked about them.
        vet_table(&ruleset_closing(rules, &own, tun, uplink, &[]).map_err(EgressError::Render)?)?;
        let families = families(rules);
        let (v4, v6) = (rules.v4_pool.is_some(), rules.v6_prefix.is_some());
        let probe = match v6 {
            true => port.probe_v6(tun)?,
            false => V6Probe {
                force_forwarding: false,
                all_forwarding: false,
            },
        };
        let device = || uplink.to_string();
        let strict = v4 && {
            let of_uplink = port.read(&Sysctl::ReversePathV4 { device: device() })?;
            of_uplink.max(port.read(&Sysctl::AllReversePathV4)?) == 1
        };
        let plan = forwarding_plan(rules, tun, uplink, probe, strict)?;
        let mut closes = Vec::new();
        for switch in &plan.set {
            let family = match &switch.sysctl {
                Sysctl::Forwarding { family, device } if device == uplink => *family,
                Sysctl::ForceForwardingV6 { device } if device == uplink => Family::V6,
                _ => continue,
            };
            if port.read(&switch.sysctl)? != 1 {
                closes.push(family);
            }
        }
        let table =
            ruleset_closing(rules, &own, tun, uplink, &closes).map_err(EgressError::Render)?;
        Ok(Self {
            table,
            tun: tun.into(),
            uplink: uplink.into(),
            steps: egress_steps(rules, &plan),
            plan,
            families,
            own,
            host_v4: match v4 {
                true => port.read(&Sysctl::AllForwardingV4)?,
                false => 0,
            },
            routes: Vec::new(),
        })
    }

    pub fn uplink(&self) -> &str {
        &self.uplink
    }

    pub fn steps(&self) -> Vec<EgressStep> {
        self.steps.clone()
    }

    /// What to record before `step` is taken. `None`: the machine is that way already.
    pub fn begin(
        &self,
        port: &mut impl EgressPort,
        step: EgressStep,
    ) -> Result<Option<Begun>, EgressError> {
        Ok(Some(match step {
            EgressStep::Table => Begun::Table,
            EgressStep::Routes(family) => Begun::Routes(family),
            EgressStep::Rule(family) => Begun::Rule {
                family,
                tun: self.tun.clone(),
            },
            EgressStep::Switch(switch) => {
                let before = port.read(&switch.sysctl)?;
                if before == switch.value {
                    return Ok(None);
                }
                let host_before = host_wide(port, &switch.sysctl)?;
                Begun::Switch(Switched {
                    switch,
                    before,
                    host_before,
                })
            }
        }))
    }

    /// Makes the change `begun` records.
    pub fn take(&mut self, port: &mut impl EgressPort, begun: &Begun) -> Result<(), EgressError> {
        match begun {
            Begun::Table => apply_table(port, &self.table)?,
            Begun::Routes(family) => {
                let routes = port.uplink_routes(*family, &self.uplink)?;
                self.put_routes(port, *family, routes)?;
            }
            Begun::Rule { family, tun } => port.put_rule(*family, tun)?,
            Begun::Switch(s) => port.write(&s.switch.sysctl, s.switch.value)?,
        }
        Ok(())
    }

    fn put_routes(
        &mut self,
        port: &mut impl EgressPort,
        family: Family,
        routes: Vec<UplinkRoute>,
    ) -> io::Result<()> {
        self.routes.retain(|(f, _)| *f != family);
        port.put_routes(family, &self.uplink, &routes)?;
        self.routes.push((family, routes));
        Ok(())
    }

    /// Every switch this exit relies on still has the value it set, nobody has switched the whole
    /// host over, and the table is there.
    pub fn check(&self, port: &mut impl EgressPort) -> Result<(), EgressError> {
        let required = self.plan.require.iter().map(|s| (s, 1));
        let set = self
            .plan
            .set
            .iter()
            .map(|Switch { sysctl, value }| (sysctl, *value));
        for (sysctl, value) in set.chain(required) {
            if port.read(sysctl)? != value {
                return Err(EgressError::ForwardingReset(sysctl.clone()));
            }
        }
        let host = Sysctl::AllForwardingV4;
        if self.families.contains(&Family::V4) && port.read(&host)? != self.host_v4 {
            return Err(EgressError::ForwardingReset(host));
        }
        match port.has_table()? {
            true => Ok(()),
            false => Err(EgressError::TableGone),
        }
    }

    /// Has the table block `own`, and the exit's routes be the uplink's, where either differs.
    pub fn follow(
        &mut self,
        port: &mut impl EgressPort,
        own: OwnNetworks,
    ) -> Result<(), EgressError> {
        if own != self.own {
            port.refill_sets(&own.refill())?;
            self.own = own;
        }
        for family in self.families.clone() {
            let routes = port.uplink_routes(family, &self.uplink)?;
            if !self.routes.contains(&(family, routes.clone())) {
                self.put_routes(port, family, routes)?;
            }
            if !port.has_rule(family, &self.tun)? {
                port.put_rule(family, &self.tun)?;
            }
        }
        Ok(())
    }
}

fn host_wide(port: &mut impl EgressPort, sysctl: &Sysctl) -> io::Result<Option<i64>> {
    sysctl.host_wide().map(|host| port.read(&host)).transpose()
}

/// Takes one change back. Safe to repeat, and where the change was never made.
pub fn undo_step(port: &mut impl EgressPort, begun: &Begun) -> io::Result<()> {
    match begun {
        Begun::Table => port.remove_table(),
        Begun::Routes(family) => port.clear_routes(*family),
        Begun::Rule { family, tun } => port.remove_rule(*family, tun),
        Begun::Switch(switched) => {
            let sysctl = &switched.switch.sysctl;
            let now = match port.read(sysctl) {
                // Its device went, and the switch with it.
                Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
                now => now?,
            };
            match switched.put_back(now, host_wide(port, sysctl)?) {
                Some(before) => port.write(sysctl, before),
                None => Ok(()),
            }
        }
    }
}
