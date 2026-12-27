//! Why a call to the helper did not do what was asked.

use std::io;

use crate::status::HelperStatus;
use crate::wire::{Refusal, Response, Stuck};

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

/// What a greeting that failed says of the helper.
pub(crate) fn status_of(e: HelperError) -> HelperStatus {
    match e {
        HelperError::NeedsUpdate { helper, agent } => HelperStatus::NeedsUpdate { helper, agent },
        HelperError::RecoveryFailed { at } => HelperStatus::RecoveryFailed { at },
        HelperError::Refused(Refusal::Busy) => HelperStatus::Busy,
        HelperError::Refused(Refusal::NotTheAgent) => HelperStatus::NotTheAgent,
        HelperError::Refused(Refusal::NotAuthorised) => HelperStatus::NotAuthorised,
        _ => HelperStatus::Missing,
    }
}

pub(crate) fn unexpected(reply: Response) -> HelperError {
    match reply {
        Response::Refused(r) => refused(r),
        other => HelperError::Unexpected(other),
    }
}

/// A refusal; an unfinished restore is its own error, whatever was asked.
pub(crate) fn refused(r: Refusal) -> HelperError {
    match r {
        Refusal::RecoveryFailed { at } => HelperError::RecoveryFailed { at },
        other => HelperError::Refused(other),
    }
}
