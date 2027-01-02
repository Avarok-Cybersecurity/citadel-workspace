//! Lends this computer's line: sets an exit up and takes it down, beside the client's engine and
//! with nothing of its. Each change is written down before it is made, and undone newest first.
//! The table that says what may pass comes before the device and goes after it, so the device
//! never exists without it. There is no kill switch: an exit without its agent is taken down.

use citadel_tun::{gateway_addresses, undo_step, Egress, EgressPort};
use citadel_vpn::{Begun, EgressStep, IpNet, OwnNetworks};
use citadel_vpn_helper_client::share::{CannotShare, ShareFault, ShareOn, MAX_OWN};

use crate::core::share::{surroundings, taken, vet, ClientHas, EXIT_DEVICE};
use crate::core::share_record::{read, whatever_it_was, written, Change};
use crate::ports::Opened;
use crate::share_ports::{ShareMachine, ShareStore};

/// The exit in force.
pub(crate) struct On {
    pub asked: ShareOn,
    pub pool: IpNet,
    /// `None` while the machine has no uplink: the table is closed.
    pub egress: Option<Egress>,
}

pub struct Lender<M: ShareMachine, S: ShareStore> {
    pub(crate) machine: M,
    store: S,
    /// Every change begun and not undone.
    pub(crate) changes: Vec<Change>,
    pub(crate) on: Option<On>,
}

/// Any failure: said in the log, and all of it put back by the caller.
pub(crate) fn failed(e: impl std::fmt::Display) -> CannotShare {
    log::error!("VPN helper: lending the line failed: {e}");
    CannotShare::Failed
}

impl<M: ShareMachine, S: ShareStore> Lender<M, S> {
    /// Takes down first what an earlier helper left: its agent's connection went with it.
    pub fn start(machine: M, mut store: S) -> Self {
        let changes = match store.load() {
            Ok(None) => Vec::new(),
            Ok(Some(bytes)) => read(&bytes),
            Err(e) => {
                log::error!("VPN helper: the exit's file cannot be read: {e}");
                whatever_it_was()
            }
        };
        let mut lender = Self {
            machine,
            store,
            changes,
            on: None,
        };
        lender.off();
        lender
    }

    /// Whether the line could be lent now.
    pub fn can(&mut self, client: &ClientHas) -> Result<(), CannotShare> {
        self.uplink_for(client).map(drop)
    }

    fn uplink_for(&mut self, client: &ClientHas) -> Result<String, CannotShare> {
        if client.another_persons {
            return Err(CannotShare::AnotherPersons);
        }
        if self.on.is_some() {
            return Err(CannotShare::AlreadyShared);
        }
        if !self.changes.is_empty() && !self.off() {
            return Err(CannotShare::Unrestored);
        }
        let uplink = self.way_out(client)?.ok_or(CannotShare::NoUplink)?;
        if self.machine.port().has_table().map_err(failed)? {
            return Err(CannotShare::AlreadyShared); // By a program of root's.
        }
        match self.machine.forwarding_forbidden().map_err(failed)? {
            true => Err(CannotShare::FirewallForbids),
            false => Ok(uplink),
        }
    }

    /// The uplink; a tunnel of ours is none.
    pub(crate) fn way_out(&mut self, client: &ClientHas) -> Result<Option<String>, CannotShare> {
        let uplink = self.machine.uplink().map_err(failed)?;
        Ok(uplink.filter(|u| u != EXIT_DEVICE && Some(u) != client.device.as_ref()))
    }

    pub fn on(
        &mut self,
        asked: ShareOn,
        client: &ClientHas,
    ) -> Result<Opened<M::Handover>, CannotShare> {
        let pool = vet(&asked).map_err(CannotShare::Refused)?;
        let uplink = self.uplink_for(client)?;
        let own = self.own_beside(&asked, &pool, client)?;
        let result = self.set_up(&asked, own, &uplink);
        match result {
            Ok((egress, opened)) => {
                self.on = Some(On {
                    asked,
                    pool,
                    egress: Some(egress),
                });
                log::info!("VPN helper: this computer lends its line, by {uplink}");
                Ok(opened)
            }
            Err(why) => {
                self.off();
                Err(why)
            }
        }
    }

    /// The networks to block, or that one of them is the clients'.
    pub(crate) fn own_beside(
        &mut self,
        asked: &ShareOn,
        pool: &IpNet,
        client: &ClientHas,
    ) -> Result<OwnNetworks, CannotShare> {
        let mut own = surroundings(&self.machine.rows().map_err(failed)?, client);
        if taken(pool, &own, client) {
            return Err(CannotShare::Overlap);
        }
        // The table lets a resolver through before it blocks the surroundings.
        let near = OwnNetworks::new(&own);
        if asked.rules.resolvers.iter().any(|r| near.contains(*r)) {
            return Err(CannotShare::Refused(ShareFault::Resolvers));
        }
        own.extend(&asked.own);
        Ok(OwnNetworks::new(&own))
    }

    fn set_up(
        &mut self,
        asked: &ShareOn,
        own: OwnNetworks,
        uplink: &str,
    ) -> Result<(Egress, Opened<M::Handover>), CannotShare> {
        let ends = (EXIT_DEVICE, uplink);
        let mut egress =
            Egress::plan(self.machine.port(), &asked.rules, own, ends).map_err(failed)?;
        let gateway = gateway_addresses(&asked.rules).map_err(failed)?;
        let gateway = gateway
            .first()
            .ok_or(CannotShare::Refused(ShareFault::Pool))?;
        self.step(&mut egress, EgressStep::Table)?;
        self.write(Change::Device)?;
        let opened = self.machine.open_exit(asked.mtu, gateway).map_err(failed)?;
        self.rest(&mut egress)?;
        Ok((egress, opened))
    }

    /// Every step after the table.
    pub(crate) fn rest(&mut self, egress: &mut Egress) -> Result<(), CannotShare> {
        let steps = egress.steps().into_iter();
        for step in steps.filter(|s| *s != EgressStep::Table) {
            self.step(egress, step)?;
        }
        Ok(())
    }

    pub(crate) fn step(
        &mut self,
        egress: &mut Egress,
        step: EgressStep,
    ) -> Result<(), CannotShare> {
        let begun = egress.begin(self.machine.port(), step).map_err(failed)?;
        let Some(begun) = begun else {
            return Ok(());
        };
        self.write(Change::Egress(begun.clone()))?;
        egress.take(self.machine.port(), &begun).map_err(failed)
    }

    fn write(&mut self, change: Change) -> Result<(), CannotShare> {
        if !self.changes.contains(&change) {
            self.changes.push(change);
        }
        self.save().map_err(failed)
    }

    fn save(&mut self) -> std::io::Result<()> {
        self.store.save(&written(&self.changes))
    }

    /// Undoes one change. The table outlives a device that could not be removed.
    pub(crate) fn undo(&mut self, change: &Change) -> std::io::Result<()> {
        match change {
            Change::Egress(begun) => undo_step(self.machine.port(), begun),
            Change::Device => self.machine.delete_exit(),
        }
    }

    /// Takes the exit down, whether or not one is up. Whether all of it is; what is not is tried
    /// again on every tick.
    pub fn off(&mut self) -> bool {
        if self.on.take().is_some() {
            log::info!("VPN helper: this computer's line is lent no longer");
        }
        if self.changes.is_empty() {
            return true;
        }
        for change in std::mem::take(&mut self.changes).into_iter().rev() {
            let open_device = self.changes.contains(&Change::Device);
            let undone = match change == Change::Egress(Begun::Table) && open_device {
                true => Err(std::io::Error::other("its device is still there")),
                false => self.undo(&change),
            };
            if let Err(e) = undone {
                log::error!("VPN helper: undoing {change:?} of the exit failed: {e}");
                self.changes.insert(0, change);
            }
        }
        let kept = match self.changes.is_empty() {
            true => self.store.clear(),
            false => self.save(),
        };
        if let Err(e) = kept {
            log::error!("VPN helper: the exit's file: {e}");
        }
        self.changes.is_empty()
    }

    /// The agent's word on the computer's own networks.
    pub fn networks(&mut self, own: Vec<IpNet>, client: &ClientHas) -> Result<(), CannotShare> {
        if own.len() > MAX_OWN {
            return Err(CannotShare::Refused(ShareFault::Own));
        }
        let on = self.on.as_mut().ok_or(CannotShare::Failed)?;
        on.asked.own = own;
        self.tick(client).map_or(Ok(()), Err)
    }
}
