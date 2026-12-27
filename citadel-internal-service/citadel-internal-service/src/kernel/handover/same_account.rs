//! Whether two records are of one account, as this device knows it: the same signing key, the same
//! server, and the same sign-in.

use super::ports::store_error;
use super::same_server::same_server;
use super::Refusal;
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
