//! `std::fs` for Citadel apps: the same names, argument order, `io::Result` and
//! `io::ErrorKind`, as `async` functions because an app cannot block on its host.
//!
//! [`Filesystem`] is what callers use; it is implemented for every [`Backend`].
//!
//! ```
//! use citadel_app_data::fs::Filesystem;
//! # use citadel_app_data::fs::{KvFs, MemKv};
//! # #[tokio::main(flavor = "current_thread")] async fn main() -> std::io::Result<()> {
//! # let folder = KvFs::new(MemKv::default());
//! async fn note(folder: &impl Filesystem) -> std::io::Result<String> {
//!     folder.create_dir_all("notes/2026").await?;
//!     folder.write("notes/2026/plan.md", "ship it").await?;
//!     folder.read_to_string("notes/2026/plan.md").await
//! }
//! assert_eq!(note(&folder).await?, "ship it");
//! # Ok(()) }
//! ```

mod backend;
#[cfg(not(target_arch = "wasm32"))]
mod disk;
mod file;
mod filesystem;
mod functions;
pub(crate) mod kv;
mod kvfs;
mod kvfs_clear;
mod kvfs_record;
mod meta;
mod options;
mod path;
mod tree;

pub use backend::{Backend, Create};
#[cfg(not(target_arch = "wasm32"))]
pub use disk::Disk;
pub use file::File;
pub use filesystem::Filesystem;
pub(crate) use kv::all_keys;
pub use kv::{Kv, KvPage, MemKv};
pub use kvfs::KvFs;
pub use meta::{DirEntry, FileType, Metadata, ReadDir};
pub use options::OpenOptions;
pub(crate) use path::within;
pub use path::{sandboxed, MAX_NAME_BYTES};
pub(crate) use tree::fail;

#[cfg(not(target_arch = "wasm32"))]
crate::free_functions!(crate::fs::Disk);
