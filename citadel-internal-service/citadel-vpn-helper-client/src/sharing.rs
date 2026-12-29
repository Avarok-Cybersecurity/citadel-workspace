//! The agent's end of lending the line: one connection for as long as the exit lasts. Blocking
//! calls with a deadline, as the rest of this crate. Dropping [`Shared`] takes the exit down.

use std::io::ErrorKind;
use std::net::Shutdown;
use std::os::fd::OwnedFd;
use std::os::unix::net::UnixStream;
use std::path::Path;
use std::time::Duration;

use citadel_vpn::IpNet;

use crate::client::HelperClient;
use crate::client_error::{unexpected, HelperError};
use crate::share::{CannotShare, ShareAsk, ShareOn, ShareSays};
use crate::wire::{Refusal, Request, Response, HELPER_PROTOCOL};

/// The exit the helper set up, while this is held.
#[derive(Debug)]
pub struct Shared {
    client: HelperClient,
    pub device: String,
}

/// Why an ask brought nothing.
enum Unasked {
    /// The helper said so.
    Said(CannotShare),
    Lost(HelperError),
}

/// What a connection that has no exit makes of it.
fn why(unasked: Unasked) -> CannotShare {
    match unasked {
        Unasked::Said(reason) => reason,
        Unasked::Lost(HelperError::Refused(refusal)) => match refusal {
            Refusal::NotAuthorised => CannotShare::NotAllowed,
            Refusal::NotTheAgent => NO_HELPER,
            Refusal::AnotherPersons => CannotShare::AnotherPersons,
            _ => CannotShare::Failed,
        },
        Unasked::Lost(HelperError::RecoveryFailed { .. }) => CannotShare::Unrestored,
        // A helper from before this request ends the connection on it.
        Unasked::Lost(HelperError::Unreachable(e)) if e.kind() == ErrorKind::UnexpectedEof => {
            CannotShare::NeedsUpdate
        }
        Unasked::Lost(_) => CannotShare::Failed,
    }
}

/// What the connection an exit lasts as long as makes of it: lost, the exit is gone too.
fn why_over(unasked: Unasked) -> CannotShare {
    match unasked {
        Unasked::Said(reason) => reason,
        Unasked::Lost(_) => CannotShare::HelperGone,
    }
}

/// No helper here takes this agent's word.
const NO_HELPER: CannotShare = match cfg!(target_os = "linux") {
    true => CannotShare::NotInstalledThisWay,
    false => CannotShare::NotOnThisSystem,
};

fn open(socket: &Path, deadline: Duration) -> Result<HelperClient, CannotShare> {
    HelperClient::open(socket, deadline).map_err(|_| NO_HELPER)
}

fn ask(client: &mut HelperClient, ask: ShareAsk) -> Result<(ShareSays, Vec<OwnedFd>), Unasked> {
    let sent = client.send(&Request::Share {
        protocol: HELPER_PROTOCOL,
        ask,
    });
    // A helper that refuses this caller, or ended the exit, may have said so and closed already.
    match (client.answer(), sent) {
        (Err(HelperError::Unreachable(_)), Err(unsent)) => Err(Unasked::Lost(unsent)),
        (Ok((Response::Share(ShareSays::Not(reason)), _)), _) => Err(Unasked::Said(reason)),
        (Ok((Response::Share(says), fds)), _) => Ok((says, fds)),
        (Ok((Response::Update { .. }, _)), _) => Err(Unasked::Said(CannotShare::NeedsUpdate)),
        (Ok((other, _)), _) => Err(Unasked::Lost(unexpected(other))),
        (Err(e), _) => Err(Unasked::Lost(e)),
    }
}

/// Whether this computer could lend its line now.
pub fn can_share(socket: &Path, deadline: Duration) -> Result<(), CannotShare> {
    can(open(socket, deadline)?)
}

fn can(mut client: HelperClient) -> Result<(), CannotShare> {
    match ask(&mut client, ShareAsk::Can).map_err(why)? {
        (ShareSays::Can, _) => Ok(()),
        _ => Err(CannotShare::Failed),
    }
}

/// Dropped, it ends the exit it is of at once, whatever a call on that one waits for.
#[derive(Debug)]
pub struct SharedEnd(UnixStream);

impl Drop for SharedEnd {
    fn drop(&mut self) {
        let _ = self.0.shutdown(Shutdown::Both);
    }
}

impl Shared {
    pub fn end(&self) -> std::io::Result<SharedEnd> {
        self.client.socket().map(SharedEnd)
    }

    /// Sets the exit up. The descriptor is the device's, for
    /// `citadel_tun::DeviceSource::Adopt`.
    pub fn on(
        socket: &Path,
        deadline: Duration,
        on: ShareOn,
    ) -> Result<(Self, OwnedFd), CannotShare> {
        Self::on_over(open(socket, deadline)?, on)
    }

    fn on_over(mut client: HelperClient, on: ShareOn) -> Result<(Self, OwnedFd), CannotShare> {
        match ask(&mut client, ShareAsk::On(on)).map_err(why)? {
            (ShareSays::On { device }, mut fds) if fds.len() == 1 => {
                Ok((Self { client, device }, fds.remove(0)))
            }
            _ => Err(CannotShare::Failed),
        }
    }

    /// The computer's own networks, whenever they change.
    pub fn networks(&mut self, own: Vec<IpNet>) -> Result<(), CannotShare> {
        match ask(&mut self.client, ShareAsk::Networks { own }).map_err(why_over)? {
            (ShareSays::Heard, _) => Ok(()),
            _ => Err(CannotShare::HelperGone),
        }
    }

    /// Why the exit ended, if it did. Waits for nothing.
    pub fn ended(&mut self) -> Option<CannotShare> {
        if self.client.has_words() {
            return Some(match self.client.answer() {
                Ok((Response::Share(ShareSays::Not(reason)), _)) => reason,
                _ => CannotShare::HelperGone,
            });
        }
        (!self.client.is_open()).then_some(CannotShare::HelperGone)
    }

    /// Takes it down, and waits until it is.
    pub fn off(mut self) -> Result<(), CannotShare> {
        match ask(&mut self.client, ShareAsk::Off).map_err(why_over)? {
            (ShareSays::Off, _) => Ok(()),
            _ => Err(CannotShare::Failed),
        }
    }
}

#[cfg(test)]
#[path = "sharing_tests.rs"]
mod tests;
