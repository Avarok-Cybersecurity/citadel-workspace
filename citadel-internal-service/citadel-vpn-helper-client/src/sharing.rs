//! The agent's end of lending the line: one connection for as long as the exit lasts. Blocking
//! calls with a deadline, as the rest of this crate. Dropping [`Shared`] takes the exit down.

use std::os::fd::OwnedFd;
use std::path::Path;
use std::time::Duration;

use citadel_vpn::IpNet;

use crate::client::HelperClient;
use crate::client_error::HelperError;
use crate::share::{CannotShare, ShareAsk, ShareOn, ShareSays};
use crate::wire::{Refusal, Request, Response, HELPER_PROTOCOL};

/// The exit the helper set up, while this is held.
#[derive(Debug)]
pub struct Shared {
    client: HelperClient,
    pub device: String,
}

fn why(e: HelperError) -> CannotShare {
    match e {
        HelperError::NeedsUpdate { .. } => CannotShare::NeedsUpdate,
        HelperError::Refused(Refusal::NotAuthorised) => CannotShare::NotAllowed,
        HelperError::Refused(Refusal::NotTheAgent) => CannotShare::NotInstalledThisWay,
        HelperError::Refused(Refusal::AnotherPersons) => CannotShare::AnotherPersons,
        HelperError::RecoveryFailed { .. } => CannotShare::Unrestored,
        // A helper from before this request ends the connection on it.
        HelperError::Unreachable(e) if e.kind() == std::io::ErrorKind::UnexpectedEof => {
            CannotShare::NeedsUpdate
        }
        HelperError::Unreachable(_) => CannotShare::NotInstalledThisWay,
        _ => CannotShare::Failed,
    }
}

fn open(socket: &Path, deadline: Duration) -> Result<HelperClient, CannotShare> {
    match cfg!(target_os = "linux") {
        true => HelperClient::open(socket, deadline).map_err(why),
        false => Err(CannotShare::NotOnThisSystem),
    }
}

fn ask(client: &mut HelperClient, ask: ShareAsk) -> Result<(ShareSays, Vec<OwnedFd>), CannotShare> {
    let sent = client.send(&Request::Share {
        protocol: HELPER_PROTOCOL,
        ask,
    });
    // A helper that refuses this caller may have said so and closed already.
    match (client.answer(), sent) {
        (Err(HelperError::Unreachable(_)), Err(unsent)) => Err(why(unsent)),
        (Ok((Response::Share(ShareSays::Not(reason)), _)), _) => Err(reason),
        (Ok((Response::Share(says), fds)), _) => Ok((says, fds)),
        (Ok((Response::Update { .. }, _)), _) => Err(CannotShare::NeedsUpdate),
        (Ok(_), _) => Err(CannotShare::Failed),
        (Err(e), _) => Err(why(e)),
    }
}

/// Whether this computer could lend its line now.
pub fn can_share(socket: &Path, deadline: Duration) -> Result<(), CannotShare> {
    ask(&mut open(socket, deadline)?, ShareAsk::Can).map(drop)
}

impl Shared {
    /// Sets the exit up. The descriptor is the device's, for
    /// `citadel_tun::DeviceSource::Adopt`.
    pub fn on(
        socket: &Path,
        deadline: Duration,
        on: ShareOn,
    ) -> Result<(Self, OwnedFd), CannotShare> {
        let mut client = open(socket, deadline)?;
        match ask(&mut client, ShareAsk::On(on))? {
            (ShareSays::On { device }, mut fds) if fds.len() == 1 => {
                Ok((Self { client, device }, fds.remove(0)))
            }
            _ => Err(CannotShare::Failed),
        }
    }

    /// The computer's own networks, whenever they change.
    pub fn networks(&mut self, own: Vec<IpNet>) -> Result<(), CannotShare> {
        ask(&mut self.client, ShareAsk::Networks { own })
            .map(drop)
            .map_err(|_| self.ended().unwrap_or(CannotShare::HelperGone))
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
        ask(&mut self.client, ShareAsk::Off).map(drop)
    }
}
