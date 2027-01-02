//! The day files of an exit's connection records in a folder of their own
//! (docs/plans/vpn/19-connection-records.md §19.7): the exit's user reads them and nobody else.

use super::connection_log::RecordFiles;
use citadel_vpn::exit_records::Date;
use std::fs::{DirBuilder, File, OpenOptions};
use std::io::{self, BufRead, BufReader, Write};
use std::path::{Path, PathBuf};

const BEFORE: &str = "connections-";
const AFTER: &str = ".tsv";

pub struct ConnectionFiles {
    folder: Option<PathBuf>,
}

impl ConnectionFiles {
    /// The files in `folder`, which is made if it is not there; `None` for a program that keeps
    /// nothing on a disk. Without a folder, and with one that others may enter, nobody can be
    /// recorded.
    pub fn in_folder(folder: Option<PathBuf>) -> Self {
        Self { folder }
    }

    fn folder(&self) -> io::Result<&Path> {
        let none = "this program keeps nothing on a disk";
        let none = || io::Error::new(io::ErrorKind::Unsupported, none);
        self.folder.as_deref().ok_or_else(none)
    }

    fn ours(&self) -> io::Result<&Path> {
        let folder = self.folder()?;
        let mut make = DirBuilder::new();
        let _ = make.recursive(true);
        #[cfg(unix)]
        let _ = std::os::unix::fs::DirBuilderExt::mode(&mut make, 0o700);
        make.create(folder)?;
        only_ours(folder)?;
        Ok(folder)
    }

    fn path(&self, day: u64) -> io::Result<PathBuf> {
        let name = format!("{BEFORE}{}{AFTER}", Date(day));
        Ok(self.folder()?.join(name))
    }
}

#[cfg(unix)]
fn only_ours(folder: &Path) -> io::Result<()> {
    use std::os::unix::fs::MetadataExt;
    let found = std::fs::symlink_metadata(folder)?;
    if found.is_dir() && found.mode() & 0o077 == 0 {
        return Ok(());
    }
    let what = format!("{} is not a folder for its owner alone", folder.display());
    Err(io::Error::new(io::ErrorKind::PermissionDenied, what))
}

/// A folder inside the user's own profile is the user's alone there.
#[cfg(not(unix))]
fn only_ours(_folder: &Path) -> io::Result<()> {
    Ok(())
}

impl RecordFiles for ConnectionFiles {
    fn days(&self) -> io::Result<Vec<u64>> {
        let mut days = Vec::new();
        for entry in std::fs::read_dir(self.ours()?)? {
            let name = entry?.file_name();
            let written = name
                .to_str()
                .and_then(|name| name.strip_prefix(BEFORE)?.strip_suffix(AFTER));
            days.extend(written.and_then(Date::read).map(|date| date.0));
        }
        Ok(days)
    }

    fn read(&self, day: u64, each: &mut dyn FnMut(&str)) -> io::Result<()> {
        let mut file = BufReader::new(File::open(self.path(day)?)?);
        let mut line = String::new();
        while file.read_line(&mut line)? > 0 {
            each(&line);
            line.clear();
        }
        Ok(())
    }

    fn append(&mut self, day: u64, text: &str) -> io::Result<()> {
        let mut open = OpenOptions::new();
        let _ = open.append(true).create(true);
        #[cfg(unix)]
        let _ = std::os::unix::fs::OpenOptionsExt::mode(&mut open, 0o600);
        let mut file: File = open.open(self.path(day)?)?;
        let before = file.metadata()?.len();
        let written = file
            .write_all(text.as_bytes())
            .and_then(|()| file.sync_data());
        if written.is_err() {
            // Half a batch would be there twice once the whole of it is written.
            file.set_len(before)?;
        }
        written
    }

    fn delete(&mut self, day: u64) -> io::Result<()> {
        std::fs::remove_file(self.path(day)?)
    }
}

#[cfg(all(test, unix))]
#[path = "connection_files_tests.rs"]
mod tests;
