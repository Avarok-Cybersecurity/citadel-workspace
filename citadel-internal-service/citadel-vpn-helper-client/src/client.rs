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

use crate::client_error::{refused, unexpected, HelperError};
use crate::fdpass::{read_frame, write_frame};
use crate::status::{judge, HelperStatus};
use crate::wire::*;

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
    /// Whether the greeting said that the kill switch blocks with no tunnel.
    found_a_block: bool,
    /// What it said of an end the person was not told of.
    ended: Option<Ended>,
}

/// The helper judges a caller by what it was at this moment.
fn connect(socket: &Path) -> io::Result<UnixStream> {
    #[cfg(target_os = "linux")]
    return crate::agent_group::holding(|| UnixStream::connect(socket))?;
    #[cfg(not(target_os = "linux"))]
    return UnixStream::connect(socket);
}

impl HelperClient {
    /// Connects and greets. `deadline` bounds every later wait on this connection too.
    pub fn connect(socket: &Path, deadline: Duration) -> Result<Self, HelperError> {
        Self::open(socket, deadline)?.greet()
    }

    fn greet(mut self) -> Result<Self, HelperError> {
        let sent = self.send(&Request::Hello {
            protocol: HELPER_PROTOCOL,
        });
        // A helper that refuses this caller may have said so and closed already: what it said
        // comes before the failure to send.
        let (reply, _) = match (self.answer(), sent) {
            (Err(HelperError::Unreachable(_)), Err(unsent)) => return Err(unsent),
            (answer, _) => answer?,
        };
        match judge(&reply) {
            HelperStatus::Ready { blocking, ended } => {
                self.ended = ended;
                self.found_a_block = blocking;
                Ok(self)
            }
            HelperStatus::NeedsUpdate { helper, agent } => {
                Err(HelperError::NeedsUpdate { helper, agent })
            }
            HelperStatus::RecoveryFailed { at } => Err(HelperError::RecoveryFailed { at }),
            HelperStatus::Busy
            | HelperStatus::NotTheAgent
            | HelperStatus::NotAuthorised
            | HelperStatus::Missing => Err(unexpected(reply)),
        }
    }

    /// Turns the VPN off without greeting: what an agent does when the helper speaks another
    /// version (a held machine during an update) and nothing else can be asked of it.
    pub fn stop_any_version(socket: &Path, deadline: Duration) -> Result<(), HelperError> {
        Self::open(socket, deadline)?.stop()
    }

    /// Whether the kill switch blocked with no tunnel when this connection greeted.
    pub fn found_a_block(&self) -> bool {
        self.found_a_block
    }

    /// The end the greeting told of.
    pub fn ended(&self) -> Option<Ended> {
        self.ended
    }

    pub(crate) fn open(socket: &Path, deadline: Duration) -> Result<Self, HelperError> {
        let sock = connect(socket).map_err(HelperError::Unreachable)?;
        sock.set_read_timeout(Some(deadline))
            .and_then(|_| sock.set_write_timeout(Some(deadline)))
            .map_err(HelperError::Unreachable)?;
        Ok(Self::over(sock))
    }

    pub(crate) fn over(sock: UnixStream) -> Self {
        Self {
            sock,
            queued: Vec::new(),
            found_a_block: false,
            ended: None,
        }
    }

    /// Asks for `plan`. Applying the Plan in force again with other `carriers` changes only them,
    /// and the answer then carries a new descriptor of the same device.
    pub fn apply(
        &mut self,
        tunnel: u64,
        plan: &Plan,
        carriers: Vec<IpAddr>,
    ) -> Result<Applied, HelperError> {
        self.send(&Request::Apply(Apply {
            plan: plan.clone(),
            carriers,
            tunnel,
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

    /// Ends the tunnel and blocks: keep the client, and `apply` or `stop` with it. Dropping it is
    /// the agent going away.
    pub fn hold(&mut self) -> Result<(), HelperError> {
        self.send(&Request::Hold)?;
        match self.answer()? {
            (Response::Held, _) => Ok(()),
            (other, _) => Err(unexpected(other)),
        }
    }

    /// Says the agent is there, every `wire::ALIVE_EVERY_SECS`. `NothingToHold`: nothing of a
    /// tunnel is in force any more.
    pub fn alive(&mut self) -> Result<(), HelperError> {
        self.send(&Request::Alive)?;
        self.heard()
    }

    fn heard(&mut self) -> Result<(), HelperError> {
        match self.answer()? {
            (Response::Heard, _) => Ok(()),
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

    pub fn end_heard(&mut self, tunnel: u64) -> Result<(), HelperError> {
        self.send(&Request::EndHeard { tunnel })?;
        self.heard()
    }

    /// A notice that has already come, without waiting for one. One the helper sent before it
    /// closed is still found.
    pub fn take_notice(&mut self) -> Result<Option<Notice>, HelperError> {
        if self.queued.is_empty() && !crate::socket_end::has_words(&self.sock) {
            return Ok(None);
        }
        self.next_notice().map(Some)
    }

    /// Whether the helper still has this connection open. Reads nothing: an answer or a notice
    /// that waits stays, and does not hide that the helper went after it.
    pub fn is_open(&self) -> bool {
        crate::socket_end::is_open(&self.sock)
    }

    /// Another handle on the same connection.
    pub(crate) fn socket(&self) -> io::Result<UnixStream> {
        self.sock.try_clone()
    }

    pub(crate) fn has_words(&self) -> bool {
        crate::socket_end::has_words(&self.sock)
    }

    pub(crate) fn send(&self, request: &Request) -> Result<(), HelperError> {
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
    pub(crate) fn answer(&mut self) -> Result<(Response, Vec<OwnedFd>), HelperError> {
        loop {
            match self.read()? {
                (Response::Notice(n), _) => self.queued.push(n),
                (Response::Refused(r), _) => return Err(refused(r)),
                other => return Ok(other),
            }
        }
    }
}

/// A close alone waits for every copy of the descriptor, and a program the agent is starting holds
/// one until it runs. What was sent before is still read.
impl Drop for HelperClient {
    fn drop(&mut self) {
        let _ = self.sock.shutdown(std::net::Shutdown::Both);
    }
}

#[cfg(test)]
#[path = "client_tests.rs"]
mod tests;
