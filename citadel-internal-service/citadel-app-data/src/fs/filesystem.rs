//! `std::fs`'s functions as methods, over any [`Backend`].

use super::backend::{Backend, Create};
use super::file::File;
use super::meta::{Metadata, ReadDir};
use super::options::OpenOptions;
use super::tree;
use crate::{MaybeSend, MaybeSync};
use std::future::Future;
use std::io::{Error, ErrorKind, Result};
use std::path::Path;

/// The functions of `std::fs`, on this folder. Implemented for every [`Backend`]; write code
/// against `&impl Filesystem` and it works on a private folder, a shared one and a disk.
pub trait Filesystem: Backend {
    fn read<P: AsRef<Path> + MaybeSend>(
        &self,
        path: P,
    ) -> impl Future<Output = Result<Vec<u8>>> + MaybeSend {
        async move { self.load(&self.resolve(path.as_ref())?).await }
    }

    /// `InvalidData` when the file is not UTF-8.
    fn read_to_string<P: AsRef<Path> + MaybeSend>(
        &self,
        path: P,
    ) -> impl Future<Output = Result<String>> + MaybeSend {
        async move {
            let bytes = self.read(path).await?;
            String::from_utf8(bytes)
                .map_err(|_| Error::new(ErrorKind::InvalidData, "the file is not UTF-8"))
        }
    }

    /// Creates or replaces the whole file, all or nothing.
    fn write<P: AsRef<Path> + MaybeSend, C: AsRef<[u8]> + MaybeSend + MaybeSync>(
        &self,
        path: P,
        contents: C,
    ) -> impl Future<Output = Result<()>> + MaybeSend {
        async move {
            let path = self.resolve(path.as_ref())?;
            self.store(&path, contents.as_ref(), Create::OrReplace)
                .await
        }
    }

    fn create_dir<P: AsRef<Path> + MaybeSend>(
        &self,
        path: P,
    ) -> impl Future<Output = Result<()>> + MaybeSend {
        async move { self.make_dir(&self.resolve(path.as_ref())?).await }
    }

    fn create_dir_all<P: AsRef<Path> + MaybeSend>(
        &self,
        path: P,
    ) -> impl Future<Output = Result<()>> + MaybeSend {
        async move { tree::create_dir_all(self, &self.resolve(path.as_ref())?).await }
    }

    /// The folder itself is `""`.
    fn read_dir<P: AsRef<Path> + MaybeSend>(
        &self,
        path: P,
    ) -> impl Future<Output = Result<ReadDir>> + MaybeSend {
        async move {
            let dir = self.resolve(path.as_ref())?;
            Ok(ReadDir::new(&dir, self.children(&dir).await?))
        }
    }

    fn metadata<P: AsRef<Path> + MaybeSend>(
        &self,
        path: P,
    ) -> impl Future<Output = Result<Metadata>> + MaybeSend {
        async move { self.stat(&self.resolve(path.as_ref())?).await }
    }

    fn exists<P: AsRef<Path> + MaybeSend>(
        &self,
        path: P,
    ) -> impl Future<Output = Result<bool>> + MaybeSend {
        async move {
            match self.metadata(path).await {
                Ok(_) => Ok(true),
                Err(e) if e.kind() == ErrorKind::NotFound => Ok(false),
                Err(e) => Err(e),
            }
        }
    }

    /// Replaces a file at `to`. In a Citadel folder the new is written before the old is removed,
    /// so a cut-off leaves both.
    fn rename<P: AsRef<Path> + MaybeSend, Q: AsRef<Path> + MaybeSend>(
        &self,
        from: P,
        to: Q,
    ) -> impl Future<Output = Result<()>> + MaybeSend {
        async move {
            let (from, to) = (self.resolve(from.as_ref())?, self.resolve(to.as_ref())?);
            self.relocate(&from, &to).await
        }
    }

    /// Answers the bytes copied.
    fn copy<P: AsRef<Path> + MaybeSend, Q: AsRef<Path> + MaybeSend>(
        &self,
        from: P,
        to: Q,
    ) -> impl Future<Output = Result<u64>> + MaybeSend {
        async move {
            let bytes = self.read(from).await?;
            self.write(to, &bytes).await?;
            Ok(bytes.len() as u64)
        }
    }

    fn remove_file<P: AsRef<Path> + MaybeSend>(
        &self,
        path: P,
    ) -> impl Future<Output = Result<()>> + MaybeSend {
        async move { self.unlink(&self.resolve(path.as_ref())?).await }
    }

    fn remove_dir<P: AsRef<Path> + MaybeSend>(
        &self,
        path: P,
    ) -> impl Future<Output = Result<()>> + MaybeSend {
        async move { self.unlink_dir(&self.resolve(path.as_ref())?).await }
    }

    /// `""` empties the folder and keeps it.
    fn remove_dir_all<P: AsRef<Path> + MaybeSend>(
        &self,
        path: P,
    ) -> impl Future<Output = Result<()>> + MaybeSend {
        async move { tree::remove_tree(self, &self.resolve(path.as_ref())?).await }
    }

    /// `File::open`: to read.
    fn open<P: AsRef<Path> + MaybeSend>(
        &self,
        path: P,
    ) -> impl Future<Output = Result<File<Self>>> + MaybeSend {
        async move { OpenOptions::new().read(true).open_in(self, path).await }
    }

    /// `File::create`: to write, from empty.
    fn create<P: AsRef<Path> + MaybeSend>(
        &self,
        path: P,
    ) -> impl Future<Output = Result<File<Self>>> + MaybeSend {
        async move {
            let mut options = OpenOptions::new();
            options.write(true).create(true).truncate(true);
            options.open_in(self, path).await
        }
    }
}

impl<B: Backend> Filesystem for B {}
