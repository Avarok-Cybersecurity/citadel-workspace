//! Whether two records are of one account, as this device knows it: the same signing key, the same
//! server, and the same sign-in.

use super::ports::store_error;
use super::same_server::{is_placed, same_server};
use super::Refusal;
use citadel_internal_service_types::LeaseHolder;
use citadel_sdk::prelude::Ratchet;
use citadel_user::auth::{DeclaredAuthenticationMode, PqAuthSide};
use citadel_user::client_account::ClientNetworkAccount;
use citadel_user::serialization::SyncIO;

type Account<R> = ClientNetworkAccount<R, R>;

fn read<R: Ratchet>(record: &[u8]) -> Result<Account<R>, Refusal> {
    Account::<R>::deserialize_from_owned_vector(record.to_vec()).map_err(store_error)
}

/// The public signing key of the account in `record`, if it holds one.
pub(crate) fn signing_key<R: Ratchet>(record: &[u8]) -> Result<Option<Vec<u8>>, Refusal> {
    let key = read::<R>(record)?.p2p_signing_key();
    Ok(key.map(|key| key.public_key()))
}

/// Whether the two are of one account and hold the same signing key.
pub(super) fn with_the_same_key<R: Ratchet>(own: &[u8], theirs: &[u8]) -> Result<bool, Refusal> {
    let (own, theirs) = (read::<R>(own)?, read::<R>(theirs)?);
    Ok(own.get_cid() == theirs.get_cid() && same_key(&own, &theirs))
}

pub(super) fn same_account<R: Ratchet>(own: &[u8], theirs: &[u8]) -> Result<bool, Refusal> {
    let (own, theirs) = (read::<R>(own)?, read::<R>(theirs)?);
    let same = own.get_cid() == theirs.get_cid()
        && same_key(&own, &theirs)
        && at_the_same_server(&own, &theirs)
        && same_sign_in(&own.auth_store(), &theirs.auth_store())?;
    Ok(same)
}

/// How two records under one number are not of one account.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Differs {
    /// Another server's, or nothing says whose; or filed under another number.
    Server,
    /// The same server's, with a signing key of its own.
    Key,
}

/// `me`: the agent that has `own`. It is another account only where taking `theirs` would replace a
/// key: one that has none yet, from before accounts had keys, has nothing to lose by it.
pub(super) fn differs<R: Ratchet>(
    own: &[u8],
    theirs: &[u8],
    me: LeaseHolder,
) -> Result<Option<Differs>, Refusal> {
    let (own, theirs) = (read::<R>(own)?, read::<R>(theirs)?);
    if own.get_cid() != theirs.get_cid() || !at_the_same_server(&own, &theirs) {
        return Ok(Some(Differs::Server));
    }
    let placed = is_placed(&own.read().byte_map);
    let has_one = |account: &Account<R>| account.p2p_signing_key().is_some();
    Ok(match (has_one(&own), has_one(&theirs)) {
        _ if same_key(&own, &theirs) => None,
        // Of two agents only the installed one is asked to take what a page says is the account.
        (false, true) => (me == LeaseHolder::InstalledAgent && !placed).then_some(Differs::Server),
        (false, false) => None,
        (true, false) if me == LeaseHolder::InstalledAgent => None,
        (true, _) if placed => Some(Differs::Key),
        (true, _) => Some(Differs::Server),
    })
}

/// Whether `theirs` may be `own` as another agent went on with it: `own` is from before accounts had
/// keys and none was drawn for it here, and one was there. All but the key is the same.
pub(super) fn drew_its_key_there<R: Ratchet>(own: &[u8], theirs: &[u8]) -> Result<bool, Refusal> {
    let (own, theirs) = (read::<R>(own)?, read::<R>(theirs)?);
    Ok(own.get_cid() == theirs.get_cid()
        && own.p2p_signing_key().is_none()
        && theirs.p2p_signing_key().is_some()
        && is_placed(&own.read().byte_map)
        && at_the_same_server(&own, &theirs)
        && same_sign_in(&own.auth_store(), &theirs.auth_store())?)
}

/// Whether the two sign in at the same server (same_server.rs).
fn at_the_same_server<R: Ratchet>(own: &Account<R>, theirs: &Account<R>) -> bool {
    let addr = |account: &Account<R>| account.get_connect_info().addr;
    let (own_addr, their_addr) = (addr(own), addr(theirs));
    let (own, theirs) = (own.read(), theirs.read());
    same_server((own_addr, &own.byte_map), (their_addr, &theirs.byte_map))
}

/// The record holds the key itself, so whoever has it was given this account or a copy of it. One
/// without a key shows nothing: anybody could write it.
fn same_key<R: Ratchet>(own: &Account<R>, theirs: &Account<R>) -> bool {
    let public = |account: &Account<R>| account.p2p_signing_key().map(|key| key.public_key());
    public(own).is_some_and(|own| public(theirs) == Some(own))
}

/// Signing in to a server that has moved the account to post-quantum factors changes the record
/// from a stored password setting to nothing secret; that way only.
fn same_sign_in(
    own: &DeclaredAuthenticationMode,
    theirs: &DeclaredAuthenticationMode,
) -> Result<bool, Refusal> {
    use DeclaredAuthenticationMode::{Argon, PostQuantum};
    let names = own.username() == theirs.username() && own.full_name() == theirs.full_name();
    let upgraded = matches!(
        (own, theirs),
        (
            Argon { .. },
            PostQuantum {
                side: PqAuthSide::Client,
                ..
            }
        )
    );
    let bytes = |mode: &DeclaredAuthenticationMode| mode.serialize_to_vector().map_err(store_error);
    Ok(names && (upgraded || bytes(own)? == bytes(theirs)?))
}

#[cfg(test)]
#[path = "same_account_tests.rs"]
mod tests;
