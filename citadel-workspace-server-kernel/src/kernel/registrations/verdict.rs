//! What a look at a username's account means for the records kept of the name.

use crate::kernel::transaction::registrations_store::RegistrationState::{self, *};
use citadel_sdk::prelude::NetworkError;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum When {
    /// The server starts: nobody asked for anything.
    Start,
    /// The account connects, or is about to be added.
    Served,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Verdict {
    /// Leave everything as it is.
    Keep,
    /// The records are the present account's: record that.
    Record,
    /// There is no account to record: note when that was seen.
    Note,
    /// The records are of a registration that is gone.
    Forget,
}

/// What follows from what is `recorded` and the account there is now. Pure.
pub(super) fn verdict(
    recorded: Option<&RegistrationState>,
    since: Option<&str>,
    when: When,
) -> Result<Verdict, NetworkError> {
    let another = match (recorded, since) {
        (None, None) => return Ok(Verdict::Note),
        (None, Some(_)) => return Ok(Verdict::Record),
        (Some(Deregistered { since: gone }), now) => {
            let came_back = now.is_some() && gone.as_deref() == now;
            return Ok(if came_back {
                Verdict::Record
            } else {
                Verdict::Forget
            });
        }
        (Some(_), None) => return Ok(Verdict::Keep),
        (Some(Since(recorded)), Some(now)) => recorded != now,
        (Some(MissingAt { at_ms }), Some(now)) => {
            if registered_by(*at_ms, now)? {
                return Ok(Verdict::Record);
            }
            true
        }
    };
    Ok(match when {
        When::Served if another => Verdict::Forget,
        _ => Verdict::Keep,
    })
}

/// Whether the account registered at `since` was registered by `at_ms`. Pure.
pub(super) fn registered_by(at_ms: u64, since: &str) -> Result<bool, NetworkError> {
    let since = chrono::DateTime::parse_from_rfc3339(since)
        .map_err(|e| NetworkError::msg(format!("'{since}' is not a registration time: {e}")))?;
    Ok(i128::from(at_ms) >= i128::from(since.timestamp_millis()))
}

/// Whether the account there is now is the one the records were given to. Pure.
pub(super) fn theirs(
    recorded: Option<&RegistrationState>,
    since: Option<&str>,
) -> Result<bool, NetworkError> {
    let settled = verdict(recorded, since, When::Served)?;
    Ok(since.is_some() && matches!(settled, Verdict::Keep | Verdict::Record))
}
