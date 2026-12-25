//! The agent's end (06 §6.1): connect, greet, apply a Plan and receive the device, stop. Blocking
//! std calls with a deadline on every wait (12.1 rule 4); the agent runs them in spawn_blocking.
//! Dropping the client without [`HelperClient::stop`] is the agent going away: the helper then
//! does what the Plan's `OnAgentGone` says.

use std::io;
use std::net::IpAddr;
use std::os::fd::OwnedFd;
use std::os::unix::net::UnixStream;
use std::path::Path;
use std::time::Duration;

use citadel_vpn::Plan;

use crate::fdpass::{read_frame, write_frame};
use crate::status::{judge, HelperStatus};
use crate::wire::*;

#[derive(Debug)]
pub enum HelperError {
    /// Nothing listening, or the connection closed: the helper is missing or was restarted.
    Unreachable(io::Error),
    /// The helper speaks another version.
    NeedsUpdate {
        helper: u16,
        agent: u16,
    },
    Refused(Refusal),
    /// An answer that is not one of the answers to what was asked.
    Unexpected(Response),
    /// `Applied` came without the device's descriptor.
    NoDevice,
}

/// The device the helper opened, now the agent's (`citadel_tun::DeviceSource::Adopt`).
#[derive(Debug)]
pub struct Applied {
    pub device: String,
    pub fd: OwnedFd,
}

/// A greeted connection to the helper.
#[derive(Debug)]
pub struct HelperClient {
    sock: UnixStream,
    /// Notices that arrived while an answer was awaited.
    queued: Vec<Notice>,
}

/// The helper's status, for the agent's greeting: one connection, one `Hello`, closed again.
pub fn status(socket: &Path, deadline: Duration) -> HelperStatus {
    match HelperClient::connect(socket, deadline) {
        Ok(_) => HelperStatus::Ready,
        Err(HelperError::NeedsUpdate { helper, agent }) => {
            HelperStatus::NeedsUpdate { helper, agent }
        }
        Err(_) => HelperStatus::Missing,
    }
}

impl HelperClient {
    /// Connects and greets. `deadline` bounds every later wait on this connection too.
    pub fn connect(socket: &Path, deadline: Duration) -> Result<Self, HelperError> {
        let sock = UnixStream::connect(socket).map_err(HelperError::Unreachable)?;
        sock.set_read_timeout(Some(deadline))
            .and_then(|_| sock.set_write_timeout(Some(deadline)))
            .map_err(HelperError::Unreachable)?;
        let mut client = Self {
            sock,
            queued: Vec::new(),
        };
        client.send(&Request::Hello {
            protocol: HELPER_PROTOCOL,
        })?;
        let (reply, _) = client.answer()?;
        match judge(&reply) {
            HelperStatus::Ready => Ok(client),
            HelperStatus::NeedsUpdate { helper, agent } => {
                Err(HelperError::NeedsUpdate { helper, agent })
            }
            HelperStatus::Missing => Err(unexpected(reply)),
        }
    }

    /// Asks for `plan`. Applying the Plan in force again with other `carriers` changes only them,
    /// and the answer then carries a new descriptor of the same device.
    pub fn apply(
        &mut self,
        plan: &Plan,
        carriers: Vec<IpAddr>,
        hold_limit: Duration,
    ) -> Result<Applied, HelperError> {
        let hold_limit_secs = u32::try_from(hold_limit.as_secs()).unwrap_or(u32::MAX);
        self.send(&Request::Apply(Apply {
            plan: plan.clone(),
            carriers,
            hold_limit_secs,
        }))?;
        match self.answer()? {
            (Response::Applied { device }, mut fds) if fds.len() == 1 => Ok(Applied {
                device,
                fd: fds.remove(0),
            }),
            (Response::Applied { .. }, _) => Err(HelperError::NoDevice),
            (other, _) => Err(unexpected(other)),
        }
    }

    /// The person turned the VPN off: the helper undoes everything.
    pub fn stop(mut self) -> Result<(), HelperError> {
        self.send(&Request::Stop)?;
        match self.answer()? {
            (Response::Stopped, _) => Ok(()),
            (other, _) => Err(unexpected(other)),
        }
    }

    /// The next notice. A read timeout is `Unreachable` with `WouldBlock`/`TimedOut`.
    pub fn next_notice(&mut self) -> Result<Notice, HelperError> {
        if !self.queued.is_empty() {
            return Ok(self.queued.remove(0));
        }
        match self.read()? {
            (Response::Notice(n), _) => Ok(n),
            (other, _) => Err(unexpected(other)),
        }
    }

    fn send(&self, request: &Request) -> Result<(), HelperError> {
        write_frame(&self.sock, &encode(request), None).map_err(HelperError::Unreachable)
    }

    fn read(&self) -> Result<(Response, Vec<OwnedFd>), HelperError> {
        let (body, fds) = read_frame(&self.sock).map_err(HelperError::Unreachable)?;
        let reply = decode(&body).map_err(|e| {
            HelperError::Unreachable(io::Error::new(io::ErrorKind::InvalidData, format!("{e:?}")))
        })?;
        Ok((reply, fds))
    }

    /// The answer to the request just sent; notices on the way are kept for `next_notice`.
    fn answer(&mut self) -> Result<(Response, Vec<OwnedFd>), HelperError> {
        loop {
            match self.read()? {
                (Response::Notice(n), _) => self.queued.push(n),
                (Response::Refused(r), _) => return Err(HelperError::Refused(r)),
                other => return Ok(other),
            }
        }
    }
}

fn unexpected(reply: Response) -> HelperError {
    match reply {
        Response::Refused(r) => HelperError::Refused(r),
        other => HelperError::Unexpected(other),
    }
}
