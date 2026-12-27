//! File contents in a [`Kv`] whose values have a size limit: in chunks, under an id, checked
//! against their hash when read.

use crate::fs::Kv;
use sha2::{Digest, Sha256};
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

/// Writes every chunk, or none that stays: a refusal (a full store) removes what it wrote.
pub(crate) async fn put(kv: &impl Kv, id: &str, bytes: &[u8]) -> Result<()> {
    for (n, chunk) in bytes.chunks(CHUNK_BYTES).enumerate() {
        if let Err(refused) = kv.set(&chunk_key(id, n), chunk.to_vec()).await {
            for written in 0..n {
                kv.delete(&chunk_key(id, written)).await?;
            }
            return Err(refused);
        }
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

pub(crate) async fn delete(kv: &impl Kv, id: &str, len: usize) -> Result<()> {
    for n in 0..chunks(len) {
        kv.delete(&chunk_key(id, n)).await?;
    }
    Ok(())
}
