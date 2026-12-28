//! File contents in a [`Kv`] whose values have a size limit: in chunks, under an id, checked
//! against their hash when read.
//!
//! The chunks go first and a record that names their id makes them a file's. Several windows
//! write to one store, and the same contents may have the same id in two of them, so chunks are
//! removed only by [`release`], and a writer calls [`settle`] once its record is there. Each
//! looks for the other after its own step: whichever is second sees the first, and puts back
//! what is missing. That holds however long a window was suspended between two steps.

use crate::fs::{all_keys, Kv};
use crate::MaybeSend;
use sha2::{Digest, Sha256};
use std::future::Future;
use std::io::{Error, ErrorKind, Result};

/// Under the 256 KiB the hosts' stores take per value.
pub(crate) const CHUNK_BYTES: usize = 240 * 1024;

pub(crate) type Sha = [u8; 32];

pub(crate) fn sha(bytes: &[u8]) -> Sha {
    Sha256::digest(bytes).into()
}

pub(crate) fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn chunks(len: usize) -> usize {
    len.div_ceil(CHUNK_BYTES)
}

fn chunk_key(id: &str, n: usize) -> String {
    format!("{id}/{n}")
}

/// Writes every chunk. A refusal (a full store) leaves some; [`release`] them.
pub(crate) async fn put(kv: &impl Kv, id: &str, bytes: &[u8]) -> Result<()> {
    for (n, chunk) in bytes.chunks(CHUNK_BYTES).enumerate() {
        kv.set(&chunk_key(id, n), chunk.to_vec()).await?;
    }
    Ok(())
}

/// After the record that names `id` is written: writes the chunks again if some were removed.
pub(crate) async fn settle(kv: &impl Kv, id: &str, bytes: &[u8]) -> Result<()> {
    if all_keys(kv, &format!("{id}/")).await?.len() < chunks(bytes.len()) {
        put(kv, id, bytes).await?;
    }
    Ok(())
}

/// The contents, or `InvalidData` when a chunk is missing or the bytes are not the ones hashed.
pub(crate) async fn get(kv: &impl Kv, id: &str, len: usize, hash: &Sha) -> Result<Vec<u8>> {
    let damaged = || Error::new(ErrorKind::InvalidData, "the file's contents are damaged");
    let mut bytes = Vec::new();
    for n in 0..chunks(len) {
        bytes.extend(kv.get(&chunk_key(id, n)).await?.ok_or_else(damaged)?);
    }
    if bytes.len() != len || sha(&bytes) != *hash {
        return Err(damaged());
    }
    Ok(bytes)
}

/// The keys of `len` bytes under `id`.
pub(crate) fn keys(id: &str, len: usize) -> Vec<String> {
    (0..chunks(len)).map(|n| chunk_key(id, n)).collect()
}

/// Removes `keys`, chunks of one id, unless a record names the id, before or meanwhile.
pub(crate) async fn release<Named>(
    kv: &impl Kv,
    keys: Vec<String>,
    named: impl Fn() -> Named + MaybeSend,
) -> Result<()>
where
    Named: Future<Output = Result<bool>> + MaybeSend,
{
    if named().await? {
        return Ok(());
    }
    for key in keys {
        let held = kv.get(&key).await?;
        kv.delete(&key).await?;
        if named().await? {
            return match held {
                Some(chunk) => kv.set(&key, chunk).await,
                None => Ok(()),
            };
        }
    }
    Ok(())
}
