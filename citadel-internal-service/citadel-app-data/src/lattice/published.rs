//! A database for others to read: one file, put in a shared folder whole.
//!
//! **One member writes, everyone reads.** The one who has the database in their private folder
//! publishes it again after changing it; every reader sees the last version that reached them,
//! whole. Two writers cannot be merged, so do not have two: when two members publish at the same
//! path, the folder keeps both files side by side, as it does for any file, and a [`published`]
//! database is one of them, never a mix.

use super::db::Db;
use super::node::invalid;
use super::{Queries, Reads};
use crate::fs::{Backend, Filesystem};
use lattice_core::{CollectionEngine, LatticeResult};
use std::path::Path;

fn no_file(path: &Path, e: std::io::Error) -> lattice_core::LatticeError {
    invalid(format!("{}: {e}", path.display()))
}

/// Writes the whole database to the file `path` of `folder`, over the one published before.
pub async fn publish<F: Backend, S: Backend>(
    db: &Db<F>,
    folder: &S,
    path: impl AsRef<Path>,
) -> LatticeResult<()> {
    let path = path.as_ref();
    let bytes = db.snapshot()?;
    folder
        .write(path, &bytes)
        .await
        .map_err(|e| no_file(path, e))
}

/// A published database, to ask: it has no way to write.
pub struct Published(CollectionEngine);

/// The database last published at `path` of `folder`, with the schema it was published with. Open
/// it again when the file changes. It comes from another member: a damaged file is an error, and
/// what it says is as true as that member.
pub async fn published<S: Backend>(folder: &S, path: impl AsRef<Path>) -> LatticeResult<Published> {
    let path = path.as_ref();
    let bytes = folder.read(path).await.map_err(|e| no_file(path, e))?;
    Ok(Published(CollectionEngine::from_bytes(&bytes)?))
}

impl Queries for Published {
    fn reads(&self) -> &impl Reads {
        &self.0
    }
}
