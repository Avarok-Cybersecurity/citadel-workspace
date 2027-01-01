//! `files`: the workspace's server file store, under the install's scope; and the files a member
//! opened in the app, each saved back to where it came from and nowhere else.

use crate::Bytes;
use alloc::string::String;
use alloc::vec::Vec;

abi_types! {
    pub struct FileEntry {
        pub path: String,
        pub is_dir: bool,
        pub size: u64,
    }

    pub struct FileList {
        pub entries: Vec<FileEntry>,
    }

    pub struct FilesList {
        pub path: String,
    }

    /// `len` bytes from `offset`; reply `BytesValue`. The host caps `len`.
    pub struct FilesRead {
        pub path: String,
        pub offset: u64,
        pub len: u32,
    }

    pub struct FilesWrite {
        pub path: String,
        pub bytes: Bytes,
    }

    pub struct FilesDelete {
        pub path: String,
    }

    /// How a file the member opened is saved back (`AppEvent::OpenFile::saves`).
    pub struct OpenedFileSaves {
        /// This opening of the file, for as long as the instance runs.
        pub file: u32,
        /// Names the file among those of the app, the same when it is opened again.
        pub name: String,
        /// The version these bytes are.
        pub rev: String,
    }

    /// Save an opened file over the version `base`; reply `OpenedFileSaved`.
    pub struct OpenedFileSave {
        pub file: u32,
        pub base: String,
        pub bytes: Bytes,
    }

    #[serde(rename_all = "snake_case")]
    pub enum OpenedFileSaved {
        Saved { rev: String },
        /// Nothing was written: the file is no longer the version `base`. This is what it holds.
        Changed { rev: String, bytes: Bytes },
    }

    /// Save a file that is nowhere yet. The page asks the person for its name and says where it
    /// goes, in their own storage; reply `NewFileSaved`, once they chose.
    pub struct NewFileSave {
        /// What it is called unless the person says otherwise, without the extension.
        pub name: String,
        /// Of the app's own `opens`.
        pub extension: String,
        pub bytes: Bytes,
    }

    #[serde(rename_all = "snake_case")]
    pub enum NewFileSaved {
        /// From now on it is the app's opened file, as if it had been opened on it.
        Saved { name: String, saves: OpenedFileSaves },
        /// The person did not save it. Nothing was written.
        Cancelled,
    }
}
