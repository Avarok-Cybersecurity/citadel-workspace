//! Callers that arrive while an agent is connected. One of them may turn the VPN off, whatever the
//! connected agent does or does not: an agent that hangs has no say in it. The same goes for
//! allowing it on again, for keeping that it was turned off, and for lending the line
//! (lending.rs). Anything else such a caller asks is answered `Busy`.

use std::os::fd::{AsFd, BorrowedFd, OwnedFd};
use std::time::Duration;

use citadel_vpn_helper_client::wire::{Refusal, Request, Response};

use crate::ports::{JournalStore, Os};
use crate::server::caller::{Caller, ANSWER_WITHIN};
use crate::server::lending::Lending;
use crate::service::Service;

/// How long one of them may take to say what it wants, and to finish saying it.
const SAYS_WITHIN: Duration = Duration::from_secs(5);
const FINISHES_WITHIN: Duration = Duration::from_secs(1);
/// The most that wait at once: past it the longest there is told `Busy` unheard.
const MOST: usize = 8;

#[derive(Default)]
pub(crate) struct Beside {
    callers: Vec<Caller>,
}

fn busy(caller: &Caller) {
    let _ = caller.answer(&Response::Refused(Refusal::Busy));
}

impl Beside {
    pub fn add(&mut self, caller: Caller) {
        if caller.sock.set_read_timeout(Some(FINISHES_WITHIN)).is_err() {
            return;
        }
        if self.callers.len() == MOST {
            busy(&self.callers.remove(0));
        }
        self.callers.push(caller);
    }

    pub fn sockets(&self) -> impl Iterator<Item = BorrowedFd<'_>> {
        self.callers.iter().map(|c| c.sock.as_fd())
    }

    /// `spoke` says which of `sockets` have something to read. A caller that comes to speak once
    /// the agent is gone is the agent.
    pub fn hear<O, J>(
        &mut self,
        spoke: &[bool],
        service: &mut Service<O, J>,
        agent: &mut Option<Caller>,
        lending: &mut Lending,
    ) where
        O: Os<Handover = OwnedFd>,
        J: JournalStore,
    {
        let callers = std::mem::take(&mut self.callers);
        for (i, mut caller) in callers.into_iter().enumerate() {
            if !spoke.get(i).is_some_and(|spoke| *spoke) {
                match caller.heard.elapsed() < SAYS_WITHIN {
                    true => self.callers.push(caller),
                    false => busy(&caller),
                }
                continue;
            }
            let Ok(request) = caller.read() else {
                continue;
            };
            match (request, agent.is_some()) {
                (Request::Share { protocol, ask }, _) => {
                    service.asked_by(Some(caller.person));
                    let kept = lending.asked(caller, protocol, ask, &service.has());
                    self.callers.extend(kept);
                }
                (Request::Stop, true) => {
                    if caller.asks(Request::Stop, service).is_ok_and(|off| off) {
                        if let Some(a) = agent.take() {
                            a.tell_end(service);
                        }
                    }
                }
                (request @ (Request::AllowOn | Request::KeepOff), true) => {
                    let _ = caller.asks(request, service);
                }
                (_, true) => busy(&caller),
                (request, false) => {
                    let patient = caller.sock.set_read_timeout(Some(ANSWER_WITHIN));
                    if patient.is_ok() && caller.asks(request, service).is_ok() {
                        *agent = Some(caller);
                    }
                }
            }
        }
    }
}
