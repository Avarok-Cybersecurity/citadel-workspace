//! An exit in force, held to what the machine is now: its networks, its uplink, its client. What
//! cannot be put right ends the exit.

use citadel_tun::{apply_table, Egress, EgressPort};
use citadel_vpn::{closed_table, Begun, EgressStep, IpNet, OwnNetworks};
use citadel_vpn_helper_client::share::CannotShare;

use crate::core::share::{ClientHas, EXIT_DEVICE};
use crate::core::share_record::Change;
use crate::lender::{failed, Lender};
use crate::share_ports::{ShareMachine, ShareStore};

impl<M: ShareMachine, S: ShareStore> Lender<M, S> {
    /// Looks at the machine. Why the exit was ended, if it was.
    pub fn tick(&mut self, client: &ClientHas) -> Option<CannotShare> {
        if self.on.is_none() {
            self.off();
            return None;
        }
        let why = self.keep(client).err()?;
        self.off();
        Some(why)
    }

    /// The client is about to use `nets`: an exit whose clients have such addresses makes way.
    pub fn make_way(&mut self, nets: &[IpNet]) -> Option<CannotShare> {
        let on = self.on.as_ref()?;
        nets.iter().find(|net| net.overlaps(&on.pool))?;
        self.off();
        Some(CannotShare::Overlap)
    }

    fn keep(&mut self, client: &ClientHas) -> Result<(), CannotShare> {
        let Some(on) = &self.on else {
            return Ok(());
        };
        let (asked, pool) = (on.asked.clone(), on.pool);
        let own = self.own_beside(&asked, &pool, client)?;
        if self.machine.forwarding_forbidden().map_err(failed)? {
            return Err(CannotShare::FirewallForbids);
        }
        let uplink = self.way_out(client)?;
        let on = self.on.as_mut().expect("looked at above");
        match (on.egress.as_mut(), uplink) {
            (Some(egress), Some(uplink)) if egress.uplink() == uplink => {
                let port = self.machine.port();
                egress.check(port).map_err(failed)?;
                egress.follow(port, own).map_err(failed)
            }
            (None, None) => match self.machine.port().has_table().map_err(failed)? {
                true => Ok(()),
                false => Err(CannotShare::Failed),
            },
            (_, uplink) => {
                self.close()?;
                match uplink {
                    Some(uplink) => self.open_by(&uplink, own),
                    None => Ok(()),
                }
            }
        }
    }

    /// Lets nothing through, then undoes everything but the table and the device.
    fn close(&mut self) -> Result<(), CannotShare> {
        let table = closed_table(EXIT_DEVICE).map_err(|e| failed(format!("{e:?}")))?;
        apply_table(self.machine.port(), &table).map_err(failed)?;
        while let Some(change) = self.changes.pop() {
            if change == Change::Device {
                self.changes.push(change);
                break;
            }
            if let Err(e) = self.undo(&change) {
                self.changes.push(change);
                return Err(failed(e));
            }
        }
        if let Some(on) = &mut self.on {
            on.egress = None;
        }
        Ok(())
    }

    fn open_by(&mut self, uplink: &str, own: OwnNetworks) -> Result<(), CannotShare> {
        let rules = match &self.on {
            Some(on) => on.asked.rules.clone(),
            None => return Ok(()),
        };
        let ends = (EXIT_DEVICE, uplink);
        let mut egress = Egress::plan(self.machine.port(), &rules, own, ends).map_err(failed)?;
        debug_assert!(self.changes.contains(&Change::Egress(Begun::Table)));
        self.step(&mut egress, EgressStep::Table)?;
        self.rest(&mut egress)?;
        if let Some(on) = &mut self.on {
            on.egress = Some(egress);
        }
        log::info!("VPN helper: this computer lends its line, by {uplink}");
        Ok(())
    }
}
