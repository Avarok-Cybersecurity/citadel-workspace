//! `std::fs::OpenOptions`.

use super::backend::{Backend, Create};
use super::file::File;
use super::filesystem::Filesystem;
use super::tree::fail;
use crate::MaybeSend;
use std::io::{Error, ErrorKind, Result};
use std::marker::PhantomData;
use std::path::Path;

/// How to open a file; `open` uses the filesystem `F` stands for by default, `open_in` any.
#[derive(Debug)]
pub struct OpenOptions<F> {
    pub(super) flags: Flags,
    of: PhantomData<fn() -> F>,
}

#[derive(Clone, Copy, Debug, Default)]
pub(super) struct Flags {
    pub read: bool,
    pub write: bool,
    pub append: bool,
    pub truncate: bool,
    pub create: bool,
    pub create_new: bool,
}

impl Flags {
    pub(super) fn writes(self) -> bool {
        self.write || self.append
    }

    /// The combinations `std` refuses.
    fn check(self) -> Result<()> {
        let makes = self.truncate || self.create || self.create_new;
        let wrong = (!self.read && !self.writes())
            || (makes && !self.writes())
            || (self.append && self.truncate && !self.create_new);
        if wrong {
            return Err(Error::new(
                ErrorKind::InvalidInput,
                "these open options do not go together",
            ));
        }
        Ok(())
    }
}

macro_rules! flags {
    ($($name:ident),*) => {$(
        pub fn $name(&mut self, on: bool) -> &mut Self {
            self.flags.$name = on;
            self
        }
    )*};
}

impl<F: Backend> OpenOptions<F> {
    #[allow(clippy::new_without_default)]
    pub fn new() -> Self {
        OpenOptions {
            flags: Flags::default(),
            of: PhantomData,
        }
    }

    flags!(read, write, append, truncate, create, create_new);

    /// Opens `path` in `folder`. `truncate` takes effect with the first commit, so a program cut
    /// off before it still has the old file.
    pub async fn open_in<P: AsRef<Path> + MaybeSend>(
        &self,
        folder: &F,
        path: P,
    ) -> Result<File<F>> {
        let flags = self.flags;
        flags.check()?;
        let path = folder.resolve(path.as_ref())?;
        if flags.create_new {
            folder.store(&path, &[], Create::New).await?;
            return Ok(File::new(folder.clone(), path, Vec::new(), flags, false));
        }
        let contents = match folder.load(&path).await {
            Ok(_) if flags.truncate => {
                return Ok(File::new(folder.clone(), path, Vec::new(), flags, true))
            }
            Ok(bytes) => bytes,
            Err(e) if e.kind() == ErrorKind::NotFound && flags.create => {
                folder.store(&path, &[], Create::OrReplace).await?;
                Vec::new()
            }
            Err(e) => return Err(e),
        };
        Ok(File::new(folder.clone(), path, contents, flags, false))
    }

    pub async fn open<P: AsRef<Path> + MaybeSend>(&self, path: P) -> Result<File<F>>
    where
        F: Default,
    {
        self.open_in(&F::default(), path).await
    }
}

impl<F: Backend + Default> File<F> {
    pub async fn open<P: AsRef<Path> + MaybeSend>(path: P) -> Result<File<F>> {
        F::default().open(path).await
    }

    pub async fn create<P: AsRef<Path> + MaybeSend>(path: P) -> Result<File<F>> {
        F::default().create(path).await
    }
}

impl<F: Backend> File<F> {
    pub fn options() -> OpenOptions<F> {
        OpenOptions::new()
    }

    pub(super) fn may(&self, allowed: bool, what: &str) -> Result<()> {
        if allowed {
            return Ok(());
        }
        Err(fail(ErrorKind::PermissionDenied, self.path(), what))
    }
}
