//! An open file: its contents in memory, with a cursor.

use super::backend::{Backend, Create};
use super::meta::Metadata;
use super::options::Flags;
use std::io::{Error, ErrorKind, Read, Result, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

/// An open file. `std::io::{Read, Write, Seek}` work on it, against a copy in memory; nothing
/// written is in the folder until [`File::sync_all`] answers, and then all of it is at once.
///
/// Two honest differences from `std::fs::File`: **dropping a file does not save it** (a drop
/// cannot wait for the host), and the last `sync_all` wins as a whole when two handles are open on
/// one path.
#[must_use = "what is written is saved by `sync_all().await`"]
#[derive(Debug)]
pub struct File<F> {
    folder: F,
    path: PathBuf,
    contents: Vec<u8>,
    at: u64,
    flags: Flags,
    unsaved: bool,
}

impl<F: Backend> File<F> {
    pub(super) fn new(
        folder: F,
        path: PathBuf,
        contents: Vec<u8>,
        flags: Flags,
        unsaved: bool,
    ) -> Self {
        File {
            folder,
            path,
            contents,
            at: 0,
            flags,
            unsaved,
        }
    }

    pub(super) fn path(&self) -> &Path {
        &self.path
    }

    /// Saves everything written so far, as one replacement of the file.
    pub async fn sync_all(&mut self) -> Result<()> {
        if self.unsaved {
            self.folder
                .store(&self.path, &self.contents, Create::OrReplace)
                .await?;
            self.unsaved = false;
        }
        Ok(())
    }

    /// The same as [`File::sync_all`].
    pub async fn sync_data(&mut self) -> Result<()> {
        self.sync_all().await
    }

    pub fn set_len(&mut self, len: u64) -> Result<()> {
        self.may(self.flags.writes(), "opened to read")?;
        self.resize(len)?;
        self.unsaved = true;
        Ok(())
    }

    /// Of the file as this handle sees it, unsaved writes included.
    pub fn metadata(&self) -> Result<Metadata> {
        Ok(Metadata::file(self.contents.len() as u64))
    }

    fn resize(&mut self, len: u64) -> Result<()> {
        let too_large = || Error::new(ErrorKind::OutOfMemory, "the file does not fit in memory");
        let len = usize::try_from(len).map_err(|_| too_large())?;
        let more = len.saturating_sub(self.contents.len());
        self.contents.try_reserve(more).map_err(|_| too_large())?;
        self.contents.resize(len, 0);
        Ok(())
    }
}

impl<F: Backend> Read for File<F> {
    fn read(&mut self, buf: &mut [u8]) -> Result<usize> {
        self.may(self.flags.read, "not opened to read")?;
        let start = usize::try_from(self.at)
            .unwrap_or(usize::MAX)
            .min(self.contents.len());
        let n = buf.len().min(self.contents.len() - start);
        buf[..n].copy_from_slice(&self.contents[start..start + n]);
        self.at += n as u64;
        Ok(n)
    }
}

impl<F: Backend> Write for File<F> {
    fn write(&mut self, buf: &[u8]) -> Result<usize> {
        self.may(self.flags.writes(), "opened to read")?;
        if self.flags.append {
            self.at = self.contents.len() as u64;
        }
        let end = self
            .at
            .checked_add(buf.len() as u64)
            .ok_or(ErrorKind::FileTooLarge)?;
        if end > self.contents.len() as u64 {
            self.resize(end)?;
        }
        let start = self.at as usize;
        self.contents[start..end as usize].copy_from_slice(buf);
        self.at = end;
        self.unsaved = true;
        Ok(buf.len())
    }

    /// Nothing: only [`File::sync_all`] saves.
    fn flush(&mut self) -> Result<()> {
        Ok(())
    }
}

impl<F: Backend> Seek for File<F> {
    fn seek(&mut self, to: SeekFrom) -> Result<u64> {
        let (base, by) = match to {
            SeekFrom::Start(at) => (at, 0),
            SeekFrom::End(by) => (self.contents.len() as u64, by),
            SeekFrom::Current(by) => (self.at, by),
        };
        self.at = base
            .checked_add_signed(by)
            .ok_or_else(|| Error::new(ErrorKind::InvalidInput, "seek before the start"))?;
        Ok(self.at)
    }
}
