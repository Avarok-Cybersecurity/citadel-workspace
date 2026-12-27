//! Files, with `std::fs`'s names. The free functions act on the app's **private folder**:
//!
//! ```ignore
//! use citadel_app_sdk::{fs, task};
//!
//! task::spawn_then(
//!     async {
//!         fs::create_dir_all("notes").await?;
//!         fs::write("notes/today.md", "ship it").await?;
//!         fs::read_to_string("notes/today.md").await
//!     },
//!     |app: &mut Notes, text: std::io::Result<String>| app.show(text),
//! );
//! ```
//!
//! | folder | where | needs | holds |
//! | --- | --- | --- | --- |
//! | the free functions, [`private`] | the person's machine, for this app and account | `storage.local` | 4 MiB |
//! | [`personal`] | the workspace server; follows the person between devices | `storage.user` | 1 MiB |
//! | [`shared`] | every member's machine, exchanged on a topic of the app | `storage.local`, `group.topic.subscribe`, `group.topic.publish` | 3 MiB |
//!
//! All are [`Filesystem`]s. None is the person's disk: a path is a key the host files under the
//! install and the member, so no path leads anywhere else, and absolute paths and `..` are
//! refused besides. The app's own `storage` keys share the quota; `fs/`, `fc/` and `sh/` are this
//! module's.
//!
//! When the host's call rate is spent a call waits for the app's next frame or event, so an app
//! that handles many files at once asks for frames (`events::request_frames`).

mod host_kv;
mod synced;

pub use citadel_app_data::fs::*;
pub use citadel_app_data::shared::{Event, Limits};
pub use host_kv::HostKv;
pub use synced::{shared, Shared, Status};
pub(crate) use synced::{storage_changed, tick};

// Over the crate's, which are the real disk in a native program.
citadel_app_data::free_functions!(KvFs<HostKv>);

pub type File = citadel_app_data::fs::File<DefaultFs>;
pub type OpenOptions = citadel_app_data::fs::OpenOptions<DefaultFs>;

/// The app's private folder on this machine: what the free functions use.
pub fn private() -> KvFs<HostKv> {
    KvFs::new(HostKv::local())
}

/// The person's folder in this app on the workspace server: the same on each of their devices.
pub fn personal() -> KvFs<HostKv> {
    KvFs::new(HostKv::user())
}
