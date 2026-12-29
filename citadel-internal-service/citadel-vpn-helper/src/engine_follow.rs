//! Following the network while a tunnel is up (06 §6.7): at the end of an apply, and whenever
//! the machine's routes change. The tunnel routes added here die with the device, so they need
//! no journal; the ones on the physical link outlive it, so they are journalled before they are
//! added. A route that cannot be added is logged and left: the firewall blocks what it would
//! have carried.

use std::io;

use citadel_vpn::IpNet;

use crate::core::follow::{wanted, Tunnel, Wanted};
use crate::core::journal::{Journal, State};
use crate::core::route::{Gateways, Route, Row};
use crate::engine::Engine;
use crate::ports::{JournalStore, Os};

impl<O: Os, J: JournalStore> Engine<O, J> {
    /// Reads the machine's routes and, for a full tunnel that is up, puts right what they need.
    /// Returns whether they changed since the last look or something was put right. After a look
    /// that put something right the next one checks again, since the kernel may have taken it back.
    /// With no tunnel up there is nothing to look for, and nothing is asked of the machine.
    pub fn follow_network(&mut self) -> io::Result<bool> {
        if self.state() != Some(&State::Up) {
            return Ok(false);
        }
        let look = (self.os.gateways()?, self.os.routes()?);
        let changed = self.seen.as_ref() != Some(&look);
        if !changed && self.settled {
            return Ok(false);
        }
        self.settled = false;
        let acted = self.fit(&look.1, &look.0)?;
        self.settled = !acted;
        self.seen = Some(look);
        Ok(changed || acted)
    }

    /// Whether anything was added or taken back.
    fn fit(&mut self, rows: &[Row], gateways: &Gateways) -> io::Result<bool> {
        let Some(j) = self.journal.clone().filter(|j| j.state == State::Up) else {
            return Ok(false);
        };
        let (Some(device), Some(local_network)) =
            (j.device.as_deref(), j.rules(j.begun).tunnel_only())
        else {
            return Ok(false);
        };
        let reserved = j.apply.plan.reserved();
        let tunnel = Tunnel {
            device,
            reserved: &reserved,
            local_network,
        };
        let want = wanted(rows, gateways, &j.on_link, &tunnel);
        if want.left_out > 0 {
            log::warn!(target: "citadel", "VPN helper: {} routes of this network stay blocked: too many to carry", want.left_out);
        }
        let covered = self.cover(rows, device, &want.covers);
        Ok(self.link(rows, &j, want)? || covered)
    }

    fn cover(&mut self, rows: &[Row], device: &str, want: &[IpNet]) -> bool {
        let mut changed = false;
        let route = |net: &IpNet| Route::Tunnel {
            net: *net,
            dev: device.to_owned(),
        };
        let had = |net: &IpNet| rows.iter().any(|r| r.dev == device && r.net == *net);
        for net in want.iter().filter(|n| !had(n)) {
            match self.os.add_route(&route(net)) {
                Ok(()) => {
                    self.covers.push(*net);
                    changed = true;
                }
                Err(err) => {
                    log::warn!(target: "citadel", "VPN helper: a local route stays blocked: {err}")
                }
            }
        }
        let (keep, stale): (Vec<IpNet>, Vec<IpNet>) =
            self.covers.iter().partition(|n| want.contains(n));
        self.covers = keep;
        for net in &stale {
            if let Err(err) = self.os.remove_route(&route(net)) {
                log::warn!(target: "citadel", "VPN helper: a tunnel route no longer needed stays: {err}");
            }
        }
        changed || !stale.is_empty()
    }

    fn link(&mut self, rows: &[Row], j: &Journal, want: Wanted) -> io::Result<bool> {
        let there = |r: &&Route| {
            let Route::OnLink { net, dev } = r else {
                return false;
            };
            rows.iter().any(|row| row.net == *net && row.dev == *dev)
        };
        let missing: Vec<&Route> = want.on_link.iter().filter(|r| !there(r)).collect();
        let stale: Vec<&Route> = j
            .on_link
            .iter()
            .filter(|r| !want.on_link.contains(r))
            .collect();
        if missing.is_empty() && stale.is_empty() {
            return Ok(false);
        }
        let mut changed = !stale.is_empty();
        let both = want.on_link.iter().chain(stale.iter().copied()).cloned();
        self.journal_mut().on_link = both.collect();
        self.save()?;
        for route in missing {
            match self.os.add_route(route) {
                Ok(()) => changed = true,
                Err(err) => {
                    log::warn!(target: "citadel", "VPN helper: multicast may stay in the tunnel: {err}")
                }
            }
        }
        for route in stale {
            self.os.remove_route(route)?;
        }
        if self.journal().on_link != want.on_link {
            self.journal_mut().on_link = want.on_link;
            self.save()?;
        }
        Ok(changed)
    }

    /// The routes on the physical link taken back: with the device gone, the machine's own do
    /// their work again.
    pub(crate) fn unlink(&mut self, j: &Journal) -> io::Result<()> {
        let mut first = Ok(());
        for route in &j.on_link {
            first = first.and(self.os.remove_route(route));
        }
        first
    }

    /// The device is gone, and the routes through it with it.
    pub(crate) fn forget_network(&mut self) {
        self.covers.clear();
        self.seen = None;
        self.settled = false;
    }
}
