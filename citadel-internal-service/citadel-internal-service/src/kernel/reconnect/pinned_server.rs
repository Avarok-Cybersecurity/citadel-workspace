//! An account that pinned its server's key comes back only to that server: a sign-in the pinned
//! server did not name itself in is never installed.

use crate::kernel::identity::{challenge::resumes_under_the_pinned_key, pin};
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::prelude::{Ratchet, ServerId};

/// Said of a server that is asked again because it names no key.
pub(super) const NAMES_NO_KEY: &str =
    "the server names no key to hold to the one this account pinned";

/// What a server that answered is to an account.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Standing {
    /// The one it pinned, or the account pinned none.
    Holds,
    /// It names no key to hold to the pin.
    NamesNoKey,
    /// It names another key than the pinned one: why it is not that server.
    Another(String),
    /// The pin could not be read.
    Unreadable,
}

/// What the server naming itself `server` is to account `cid`.
pub(crate) async fn standing<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    server: Option<ServerId>,
) -> Standing {
    match pin::load(this.remote(), cid).await {
        Ok(pin) => of(pin.as_ref(), server),
        Err(why) => {
            citadel_sdk::logging::warn!(target: super::LOG_TARGET, "[Reconnect] {cid}'s pin is unreadable: {why}");
            Standing::Unreadable
        }
    }
}

fn of(pin: Option<&pin::Pin>, server: Option<ServerId>) -> Standing {
    let Some((pin, key)) = pin.and_then(|pin| Some((pin, pin.server_pk.as_ref()?))) else {
        return Standing::Holds;
    };
    if server.is_none() {
        return Standing::NamesNoKey;
    }
    match resumes_under_the_pinned_key(pin, key, server) {
        Ok(()) => Standing::Holds,
        Err(mismatch) => Standing::Another(format!(
            "{} is not the server this account pinned: {}",
            pin.domain, mismatch.why
        )),
    }
}

/// Whether the session whose server is now `standing`, and named a key before when `named`,
/// waits for a server that names one.
pub(super) fn stopped_naming(standing: &Standing, named: bool) -> bool {
    named && *standing == Standing::NamesNoKey
}

#[cfg(test)]
#[path = "pinned_server_tests.rs"]
mod tests;
