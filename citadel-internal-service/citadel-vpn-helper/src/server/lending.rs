//! Lending the line, beside whatever the client's connection does: one connection at a time holds
//! the exit, and its end is the exit's.

use std::os::fd::{AsFd, BorrowedFd, OwnedFd};
use std::time::Duration;

use citadel_vpn::{IpNet, Plan};
use citadel_vpn_helper_client::fdpass::write_frame;
use citadel_vpn_helper_client::share::{CannotShare, ShareAsk, ShareOn, ShareSays};
use citadel_vpn_helper_client::wire::{encode, Request, Response, HELPER_PROTOCOL};

use crate::core::share::{plan_nets, ClientHas};
use crate::lender::Lender;
use crate::ports::Opened;
use crate::server::caller::Caller;
use crate::share_ports::{ShareMachine, ShareStore};

/// How long the holder may take to finish a sentence: the loop waits for nobody longer.
const FINISHES_WITHIN: Duration = Duration::from_secs(1);

/// An exit's life, whatever the machine.
pub(crate) trait Lends {
    fn can(&mut self, client: &ClientHas) -> Result<(), CannotShare>;
    fn on(&mut self, asked: ShareOn, client: &ClientHas) -> Result<Opened<OwnedFd>, CannotShare>;
    fn networks(&mut self, own: Vec<IpNet>, client: &ClientHas) -> Result<(), CannotShare>;
    fn off(&mut self) -> bool;
    fn tick(&mut self, client: &ClientHas) -> Option<CannotShare>;
    fn make_way(&mut self, nets: &[IpNet]) -> Option<CannotShare>;
}

impl<M: ShareMachine<Handover = OwnedFd>, S: ShareStore> Lends for Lender<M, S> {
    fn can(&mut self, client: &ClientHas) -> Result<(), CannotShare> {
        Lender::can(self, client)
    }
    fn on(&mut self, asked: ShareOn, client: &ClientHas) -> Result<Opened<OwnedFd>, CannotShare> {
        Lender::on(self, asked, client)
    }
    fn networks(&mut self, own: Vec<IpNet>, client: &ClientHas) -> Result<(), CannotShare> {
        Lender::networks(self, own, client)
    }
    fn off(&mut self) -> bool {
        Lender::off(self)
    }
    fn tick(&mut self, client: &ClientHas) -> Option<CannotShare> {
        Lender::tick(self, client)
    }
    fn make_way(&mut self, nets: &[IpNet]) -> Option<CannotShare> {
        Lender::make_way(self, nets)
    }
}

/// A system that has no exit.
#[cfg(any(not(target_os = "linux"), feature = "fake-os"))]
pub(crate) struct NotHere;

#[cfg(any(not(target_os = "linux"), feature = "fake-os"))]
impl Lends for NotHere {
    fn can(&mut self, _: &ClientHas) -> Result<(), CannotShare> {
        Err(CannotShare::NotOnThisSystem)
    }
    fn on(&mut self, _: ShareOn, _: &ClientHas) -> Result<Opened<OwnedFd>, CannotShare> {
        Err(CannotShare::NotOnThisSystem)
    }
    fn networks(&mut self, _: Vec<IpNet>, _: &ClientHas) -> Result<(), CannotShare> {
        Err(CannotShare::NotOnThisSystem)
    }
    fn off(&mut self) -> bool {
        true
    }
    fn tick(&mut self, _: &ClientHas) -> Option<CannotShare> {
        None
    }
    fn make_way(&mut self, _: &[IpNet]) -> Option<CannotShare> {
        None
    }
}

pub(crate) struct Lending {
    lends: Box<dyn Lends>,
    holder: Option<Caller>,
}

fn says(result: Result<ShareSays, CannotShare>) -> Response {
    Response::Share(result.unwrap_or_else(ShareSays::Not))
}

impl Lending {
    pub fn new(lends: Box<dyn Lends>) -> Self {
        Self {
            lends,
            holder: None,
        }
    }

    pub fn socket(&self) -> Option<BorrowedFd<'_>> {
        self.holder.as_ref().map(|h| h.sock.as_fd())
    }

    /// One request of a connection that has not greeted. The caller is given back unless it holds
    /// the exit from here on, or went.
    pub fn asked(
        &mut self,
        caller: Caller,
        protocol: u16,
        ask: ShareAsk,
        client: &ClientHas,
    ) -> Option<Caller> {
        if protocol != HELPER_PROTOCOL {
            let update = Response::Update {
                helper: HELPER_PROTOCOL,
            };
            return caller.answer(&update).is_ok().then_some(caller);
        }
        let ShareAsk::On(asked) = ask else {
            let answer = match ask {
                ShareAsk::Can => self.lends.can(client).map(|()| ShareSays::Can),
                // Not this connection's exit to change, or none is there.
                _ => Err(CannotShare::Failed),
            };
            return caller.answer(&says(answer)).is_ok().then_some(caller);
        };
        match self.lends.on(asked, client) {
            Err(why) => caller.answer(&says(Err(why))).is_ok().then_some(caller),
            Ok(opened) => {
                let on = Response::Share(ShareSays::On {
                    device: opened.name,
                });
                let patient = caller.sock.set_read_timeout(Some(FINISHES_WITHIN));
                let fd = Some(opened.handover.as_fd());
                match patient.and_then(|()| write_frame(&caller.sock, &encode(&on), fd)) {
                    Ok(()) => self.holder = Some(caller),
                    Err(_) => drop(self.lends.off()),
                }
                None
            }
        }
    }

    /// The holder's socket has something: a request, or its end.
    pub fn hear(&mut self, client: &ClientHas) {
        let Some(mut holder) = self.holder.take() else {
            return;
        };
        let answer = match holder.read() {
            Ok(Request::Share { protocol: _, ask }) => match ask {
                ShareAsk::Can => Err(CannotShare::AlreadyShared),
                ShareAsk::On(_) => Err(CannotShare::AlreadyShared),
                ShareAsk::Networks { own } => {
                    let heard = self.lends.networks(own, client);
                    if let Err(why) = heard {
                        self.lends.off();
                        let _ = holder.answer(&says(Err(why)));
                        return;
                    }
                    Ok(ShareSays::Heard)
                }
                ShareAsk::Off => {
                    let answer = match self.lends.off() {
                        true => Ok(ShareSays::Off),
                        false => Err(CannotShare::Unrestored),
                    };
                    let _ = holder.answer(&says(answer));
                    return;
                }
            },
            // Its end, or nothing an agent says here: the exit goes with it.
            _ => {
                self.lends.off();
                return;
            }
        };
        match holder.answer(&says(answer)) {
            Ok(()) => self.holder = Some(holder),
            Err(_) => drop(self.lends.off()),
        }
    }

    pub fn tick(&mut self, client: &ClientHas) {
        let ended = self.lends.tick(client);
        self.tell(ended);
    }

    /// The client is about to apply `plan`.
    pub fn make_way(&mut self, plan: &Plan) {
        let ended = self.lends.make_way(&plan_nets(plan));
        self.tell(ended);
    }

    fn tell(&mut self, ended: Option<CannotShare>) {
        let Some(why) = ended else {
            return;
        };
        log::warn!("VPN helper: this computer's line is lent no longer: {why:?}");
        if let Some(holder) = self.holder.take() {
            let _ = holder.answer(&says(Err(why)));
        }
    }
}

#[cfg(test)]
#[path = "lending_tests.rs"]
mod tests;
