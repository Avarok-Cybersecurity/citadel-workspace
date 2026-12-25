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
    /// The helper could not put the machine back after a crash, and applies nothing until it can.
    RecoveryFailed {
        at: Stuck,
    },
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
    /// What the greeting said of a hold in force.
    hold_left: Option<Duration>,
}

/// The helper's status, for the agent's greeting: one connection, one `Hello`, closed again.
pub fn status(socket: &Path, deadline: Duration) -> HelperStatus {
    match HelperClient::connect(socket, deadline) {
        Ok(c) => HelperStatus::Ready {
            hold_left_secs: c
                .hold_left
                .map(|d| u32::try_from(d.as_secs()).unwrap_or(u32::MAX)),
        },
        Err(e) => status_of(e),
    }
}

/// What a greeting that failed says of the helper.
fn status_of(e: HelperError) -> HelperStatus {
    match e {
        HelperError::NeedsUpdate { helper, agent } => HelperStatus::NeedsUpdate { helper, agent },
        HelperError::RecoveryFailed { at } => HelperStatus::RecoveryFailed { at },
        HelperError::Refused(Refusal::Busy) => HelperStatus::Busy,
        _ => HelperStatus::Missing,
    }
}

impl HelperClient {
    /// Connects and greets. `deadline` bounds every later wait on this connection too.
    pub fn connect(socket: &Path, deadline: Duration) -> Result<Self, HelperError> {
        let mut client = Self::open(socket, deadline)?;
        client.send(&Request::Hello {
            protocol: HELPER_PROTOCOL,
        })?;
        let (reply, _) = client.answer()?;
        match judge(&reply) {
            HelperStatus::Ready { hold_left_secs } => {
                client.hold_left = hold_left_secs.map(|s| Duration::from_secs(u64::from(s)));
                Ok(client)
            }
            HelperStatus::NeedsUpdate { helper, agent } => {
                Err(HelperError::NeedsUpdate { helper, agent })
            }
            HelperStatus::RecoveryFailed { at } => Err(HelperError::RecoveryFailed { at }),
            HelperStatus::Busy | HelperStatus::Missing => Err(unexpected(reply)),
        }
    }

    /// Turns the VPN off without greeting: what an agent does when the helper speaks another
    /// version (a held machine during an update) and nothing else can be asked of it.
    pub fn stop_any_version(socket: &Path, deadline: Duration) -> Result<(), HelperError> {
        Self::open(socket, deadline)?.stop()
    }

    /// A hold in force when this connection greeted, and what it had left.
    pub fn hold_left(&self) -> Option<Duration> {
        self.hold_left
    }

    fn open(socket: &Path, deadline: Duration) -> Result<Self, HelperError> {
        let sock = UnixStream::connect(socket).map_err(HelperError::Unreachable)?;
        sock.set_read_timeout(Some(deadline))
            .and_then(|_| sock.set_write_timeout(Some(deadline)))
            .map_err(HelperError::Unreachable)?;
        Ok(Self {
            sock,
            queued: Vec::new(),
            hold_left: None,
        })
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
                (Response::Refused(r), _) => return Err(refused(r)),
                other => return Ok(other),
            }
        }
    }
}

fn unexpected(reply: Response) -> HelperError {
    match reply {
        Response::Refused(r) => refused(r),
        other => HelperError::Unexpected(other),
    }
}

/// A refusal; an unfinished restore is its own error, whatever was asked.
fn refused(r: Refusal) -> HelperError {
    match r {
        Refusal::RecoveryFailed { at } => HelperError::RecoveryFailed { at },
        other => HelperError::Refused(other),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_unfinished_restore_is_its_own_error_whatever_was_asked() {
        let stuck = Refusal::RecoveryFailed { at: Stuck::Rules };
        assert!(matches!(
            refused(stuck.clone()),
            HelperError::RecoveryFailed { at: Stuck::Rules }
        ));
        assert!(matches!(
            unexpected(Response::Refused(stuck)),
            HelperError::RecoveryFailed { at: Stuck::Rules }
        ));
        assert!(matches!(
            refused(Refusal::Busy),
            HelperError::Refused(Refusal::Busy)
        ));
    }

    #[test]
    fn a_held_helper_is_busy_not_missing() {
        assert_eq!(
            status_of(HelperError::Refused(Refusal::Busy)),
            HelperStatus::Busy
        );
        assert_eq!(
            status_of(HelperError::RecoveryFailed { at: Stuck::Dns }),
            HelperStatus::RecoveryFailed { at: Stuck::Dns }
        );
        let update = HelperError::NeedsUpdate {
            helper: 2,
            agent: 1,
        };
        assert_eq!(
            status_of(update),
            HelperStatus::NeedsUpdate {
                helper: 2,
                agent: 1
            }
        );
        for missing in [
            HelperError::Refused(Refusal::NotGreeted),
            HelperError::NoDevice,
            HelperError::Unreachable(io::Error::from(io::ErrorKind::NotFound)),
        ] {
            assert_eq!(status_of(missing), HelperStatus::Missing);
        }
    }
}
