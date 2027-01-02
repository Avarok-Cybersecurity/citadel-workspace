//! Which key a workspace's VPN server list is checked under (docs/plans/vpn/03 §3.4, check 1), and
//! whether its server's offer of itself is taken.
//!
//! An account that pinned its server's key uses the pin and nothing else. One that did not (a
//! plain sign-up) uses the key the server's `Hello` carries beside the list, and only when its
//! whole digest is the id the server named inside this session's sealed sign-in answer: the
//! carried key never vouches for itself. A server that names another id than the one this device
//! accepted lists or agreed under is refused, never taken up in silence. Pure.

use citadel_identity::{server_id, MlDsa65Pk};
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::prelude::Ratchet;

use super::advertised::NotAccepted;
use crate::kernel::CitadelWorkspaceService;

impl<T: IOInterface, R: Ratchet> CitadelWorkspaceService<T, R> {
    /// Take a workspace's VPN server list from a server whose certificate this agent does not
    /// verify. For development and tests: whoever answers at the address is then the server.
    pub fn with_lists_from_uncertified_servers(mut self) -> Self {
        self.takes_uncertified_lists = true;
        self
    }
}

/// The pin as the account's record holds it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Pinned {
    Key(MlDsa65Pk),
    /// A fingerprint no challenge has proved a key for yet.
    FingerprintOnly,
    /// No pin: the account was not registered with an identity on this device.
    None,
    Unreadable,
}

/// What this device knows of an account that holds no pin.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Unpinned {
    /// The name is a plain one, never one an identity registers (`handle@domain`).
    pub(crate) plain_name: bool,
    /// The account was made here by a plain sign-up (identity/signed_up_here.rs).
    pub(crate) signed_up_here: bool,
    /// The agent verifies the server's certificate, or was started to do without.
    pub(crate) server_certified: bool,
    /// This device accepted a list from, or agreed to, a server with another id.
    pub(crate) another_server_before: bool,
}

impl Unpinned {
    /// Whether an account without a pin takes the id its server named at sign-in as its own's.
    fn takes_its_word(self) -> Result<(), NotAccepted> {
        if !self.plain_name && !self.signed_up_here {
            return Err(NotAccepted::NoPinHere);
        }
        if !self.server_certified {
            return Err(NotAccepted::UncertifiedServer);
        }
        if self.another_server_before {
            return Err(NotAccepted::ServerKeyChanged);
        }
        Ok(())
    }
}

/// Whether the server that named `session` as its id in this session's sealed sign-in answer is the
/// account's: what it says of itself needs no other key.
pub(crate) fn is_the_accounts(
    pinned: &Pinned,
    unpinned: Unpinned,
    session: Option<[u8; 32]>,
) -> Result<(), NotAccepted> {
    match pinned {
        Pinned::Unreadable => return Err(NotAccepted::PinUnreadable),
        Pinned::FingerprintOnly => return Err(NotAccepted::PinUnproved),
        Pinned::None => unpinned.takes_its_word()?,
        Pinned::Key(_) => {}
    }
    let session = session.ok_or(NotAccepted::ServerTooOld)?;
    match pinned {
        Pinned::Key(pin) if server_id(pin) != session => Err(NotAccepted::ServerKeyChanged),
        _ => Ok(()),
    }
}

/// The key to check the list under, for a session whose server named `session` as its id and
/// whose `Hello` carried `carried`.
pub(crate) fn trusted(
    pinned: &Pinned,
    unpinned: Unpinned,
    carried: Option<&[u8]>,
    session: Option<[u8; 32]>,
) -> Result<MlDsa65Pk, NotAccepted> {
    let carried = carried.map(MlDsa65Pk::from_bytes);
    match pinned {
        Pinned::Unreadable => return Err(NotAccepted::PinUnreadable),
        Pinned::FingerprintOnly => return Err(NotAccepted::PinUnproved),
        Pinned::Key(pin) => {
            return match carried {
                Some(Ok(key)) if key != *pin => Err(NotAccepted::ServerKeyChanged),
                Some(Err(why)) => Err(NotAccepted::Refused(why.to_string())),
                _ => Ok(pin.clone()),
            }
        }
        Pinned::None => {}
    }
    unpinned.takes_its_word()?;
    let (Some(carried), Some(session)) = (carried, session) else {
        return Err(NotAccepted::ServerTooOld);
    };
    let key = carried.map_err(|why| NotAccepted::Refused(why.to_string()))?;
    match server_id(&key) == session {
        true => Ok(key),
        false => Err(NotAccepted::ServerKeyChanged),
    }
}

#[cfg(test)]
#[path = "list_key_tests.rs"]
mod tests;
