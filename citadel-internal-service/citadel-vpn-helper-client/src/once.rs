//! What takes one connection, closed again.

use std::path::Path;
use std::time::Duration;

use crate::client::HelperClient;
use crate::client_error::{status_of, unexpected, HelperError};
use crate::status::HelperStatus;
use crate::wire::{Request, Response};

/// The helper's status, for the agent's greeting: one connection, one `Hello`, closed again.
pub fn status(socket: &Path, deadline: Duration) -> HelperStatus {
    match HelperClient::connect(socket, deadline) {
        Ok(c) => HelperStatus::Ready {
            hold_left_secs: c
                .hold_left()
                .map(|d| u32::try_from(d.as_secs()).unwrap_or(u32::MAX)),
            ended: c.ended(),
        },
        Err(e) => status_of(e),
    }
}

/// Says the person was told of the end of `tunnel`: one connection, closed again.
pub fn end_heard(socket: &Path, deadline: Duration, tunnel: u64) -> Result<(), HelperError> {
    HelperClient::connect(socket, deadline)?.end_heard(tunnel)
}

/// The person allows the VPN on again after turning it off outside the agent. Starts nothing.
pub fn allow_on(socket: &Path, deadline: Duration) -> Result<(), HelperError> {
    let mut client = HelperClient::open(socket, deadline)?;
    client.send(&Request::AllowOn)?;
    match client.answer()? {
        (Response::Heard { .. }, _) => Ok(()),
        (other, _) => Err(unexpected(other)),
    }
}

/// Has the helper keep that this person turned the VPN off. Whether that is on disk: if not, a
/// restart of the computer may lose it.
pub fn keep_off(socket: &Path, deadline: Duration) -> Result<bool, HelperError> {
    let mut client = HelperClient::open(socket, deadline)?;
    client.send(&Request::KeepOff)?;
    match client.answer()? {
        (Response::Kept { on_disk }, _) => Ok(on_disk),
        (other, _) => Err(unexpected(other)),
    }
}
