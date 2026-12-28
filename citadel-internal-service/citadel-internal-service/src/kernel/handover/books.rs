//! The two books a browser shares with the installed agent, as the agent takes them: entries of the
//! accounts it takes in the same handover are added, and one it has is not replaced by another's.

use crate::kernel::p2p_kex::{book::PinBook, standing::StandingBook};
use citadel_internal_service_types::AccountRecordKey;
use std::collections::BTreeSet;

/// This agent's peer keys, with those of `taken` accounts that it lacks.
pub(super) fn add_pins(
    own: Option<&[u8]>,
    theirs: &[u8],
    taken: &BTreeSet<u64>,
) -> Result<Vec<u8>, String> {
    let mut book = own.map(PinBook::decode).transpose()?.unwrap_or_default();
    book.add_of(PinBook::decode(theirs)?, taken);
    Ok(book.encode())
}

/// This agent's device standings, with those of `taken` accounts.
pub(super) fn add_standings(
    own: Option<&[u8]>,
    theirs: &[u8],
    taken: &BTreeSet<u64>,
) -> Result<Vec<u8>, String> {
    let own = own.map(StandingBook::decode).transpose()?;
    let mut book = own.unwrap_or_default();
    book.add_of(StandingBook::decode(theirs)?, taken);
    book.encode()
}

/// Book `key` with the entries of the accounts `of` names alone.
pub(super) fn only(
    key: AccountRecordKey,
    book: &[u8],
    of: impl Fn(u64) -> bool,
) -> Result<Vec<u8>, String> {
    let named = accounts(key, book)?.into_iter().filter(|cid| of(*cid));
    add(key, None, book, &named.collect())
}

/// Book `key` as a browser follows the installed agent's: `theirs`, which is of the accounts
/// `named` with it, and this browser's own entries for the others, which that copy does not carry.
/// A book here that does not read has none to keep: a refusal would stop every later copy too.
pub(super) fn followed(
    key: AccountRecordKey,
    own: Option<&[u8]>,
    theirs: &[u8],
    named: &BTreeSet<u64>,
) -> Result<Vec<u8>, String> {
    let held = own.and_then(|own| Some((own, accounts(key, own).ok()?)));
    let Some((own, held)) = held else {
        return Ok(theirs.to_vec());
    };
    let others: BTreeSet<u64> = held.difference(named).copied().collect();
    match others.is_empty() {
        true => Ok(theirs.to_vec()),
        false => add(key, Some(theirs), own, &others),
    }
}

fn accounts(key: AccountRecordKey, book: &[u8]) -> Result<BTreeSet<u64>, String> {
    Ok(match key {
        AccountRecordKey::PeerPins => PinBook::decode(book)?.accounts(),
        _ => StandingBook::decode(book)?.accounts(),
    })
}

fn add(
    key: AccountRecordKey,
    own: Option<&[u8]>,
    theirs: &[u8],
    of: &BTreeSet<u64>,
) -> Result<Vec<u8>, String> {
    match key {
        AccountRecordKey::PeerPins => add_pins(own, theirs, of),
        _ => add_standings(own, theirs, of),
    }
}

#[cfg(test)]
#[path = "books_tests.rs"]
mod tests;
