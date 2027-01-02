//! What takes one connection, closed again, and a connection that waits for such a one to end.

use std::path::Path;
use std::time::{Duration, Instant};

use crate::client::HelperClient;
use crate::client_error::{status_of, unexpected, HelperError};
use crate::status::HelperStatus;
use crate::wire::{Refusal, Request, Response};

/// Between two greetings of one that waits its turn.
const ASKS_AGAIN: Duration = Duration::from_millis(20);

/// The helper's status, for the agent's greeting: one connection, one `Hello`, closed again.
pub fn status(socket: &Path, deadline: Duration) -> HelperStatus {
    status_in_turn(socket, deadline, Duration::ZERO)
}

/// [`status`], asked in turn ([`connect_in_turn`]).
pub fn status_in_turn(socket: &Path, deadline: Duration, turn: Duration) -> HelperStatus {
    match connect_in_turn(socket, deadline, turn) {
        Ok(c) => HelperStatus::Ready {
            blocking: c.found_a_block(),
            ended: c.ended(),
        },
        Err(e) => status_of(e),
    }
}

/// Connects and greets. The helper has one agent at a time, and whoever asks it a question is that
/// agent for a moment: one that is told `Busy` greets again until `turn` has passed. An agent that
/// stays is still `Busy` then.
pub fn connect_in_turn(
    socket: &Path,
    deadline: Duration,
    turn: Duration,
) -> Result<HelperClient, HelperError> {
    let began = Instant::now();
    loop {
        match HelperClient::connect(socket, deadline) {
            Err(HelperError::Refused(Refusal::Busy)) if began.elapsed() < turn => {
                std::thread::sleep(ASKS_AGAIN);
            }
            greeted => return greeted,
        }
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
        (Response::Heard, _) => Ok(()),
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
