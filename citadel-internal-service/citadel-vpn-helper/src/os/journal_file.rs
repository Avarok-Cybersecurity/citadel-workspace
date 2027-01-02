//! The journal's file (06 §6.6, 11 §11.3): in a directory only root can write, replaced by
//! rename, opened without following links. Its name is the helper's, never the caller's.

use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};

use nix::fcntl::OFlag;

use crate::core::journal::Journal;
use crate::core::record::Record;
use crate::os::tool::trusted;
use crate::ports::JournalStore;
use crate::share_ports::ShareStore;

const NAME: &str = "journal";
const RECORD: &str = "record";
const SHARE: &str = "share";
const LIMIT: u64 = 64 * 1024;

pub struct FileJournal {
    dir: PathBuf,
}

fn no_follow() -> i32 {
    OFlag::O_NOFOLLOW.bits()
}

impl FileJournal {
    /// `dir` must exist, be a real directory (not a link) and be root's alone.
    pub fn open(dir: &Path) -> io::Result<Self> {
        let meta = fs::symlink_metadata(dir)?;
        if !meta.is_dir() {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "the journal directory is not a directory",
            ));
        }
        trusted(dir)?;
        Ok(Self {
            dir: dir.to_owned(),
        })
    }

    fn sync_dir(&self) -> io::Result<()> {
        File::open(&self.dir)?.sync_all()
    }

    fn read(&self, name: &str) -> io::Result<Option<Vec<u8>>> {
        let file = OpenOptions::new()
            .read(true)
            .custom_flags(no_follow())
            .open(self.dir.join(name));
        let file = match file {
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
            other => other?,
        };
        let mut bytes = Vec::new();
        file.take(LIMIT + 1).read_to_end(&mut bytes)?;
        if bytes.len() as u64 > LIMIT {
            let why = format!("{name} too long");
            return Err(io::Error::new(io::ErrorKind::InvalidData, why));
        }
        Ok(Some(bytes))
    }

    fn remove(&self, name: &str) -> io::Result<()> {
        match fs::remove_file(self.dir.join(name)) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e),
            _ => {}
        }
        self.sync_dir()
    }

    fn replace(&self, name: &str, bytes: &[u8]) -> io::Result<()> {
        let tmp = self.dir.join(format!("{name}.tmp"));
        let _ = fs::remove_file(&tmp);
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .custom_flags(no_follow())
            .open(&tmp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        fs::rename(&tmp, self.dir.join(name))?;
        self.sync_dir()
    }
}

/// The exit's own file, beside the client's journal.
pub struct ShareFile(FileJournal);

impl ShareFile {
    pub fn open(dir: &Path) -> io::Result<Self> {
        FileJournal::open(dir).map(Self)
    }
}

impl ShareStore for ShareFile {
    fn load(&mut self) -> io::Result<Option<Vec<u8>>> {
        self.0.read(SHARE)
    }

    fn save(&mut self, bytes: &[u8]) -> io::Result<()> {
        self.0.replace(SHARE, bytes)
    }

    fn clear(&mut self) -> io::Result<()> {
        self.0.remove(SHARE)
    }
}

impl JournalStore for FileJournal {
    fn load(&mut self) -> io::Result<Option<Vec<u8>>> {
        self.read(NAME)
    }

    fn save(&mut self, journal: &Journal) -> io::Result<()> {
        self.replace(NAME, &journal.encode())
    }

    fn clear(&mut self) -> io::Result<()> {
        self.remove(NAME)
    }

    fn record(&mut self) -> io::Result<Option<Vec<u8>>> {
        self.read(RECORD)
    }

    fn keep(&mut self, record: &Record) -> io::Result<()> {
        self.replace(RECORD, &record.encode())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::route::Gateways;
    use crate::test_plan::{apply, plan};
    use std::os::unix::fs::PermissionsExt;

    fn dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("vpn-helper-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir(&d).unwrap();
        fs::set_permissions(&d, fs::Permissions::from_mode(0o700)).unwrap();
        d
    }

    #[test]
    fn saves_replace_loads_read_and_clear_removes() {
        let d = dir("rw");
        let mut j = FileJournal::open(&d).unwrap();
        assert_eq!(j.load().unwrap(), None);
        let journal = Journal::new(apply(plan()), Gateways::default());
        j.save(&journal).unwrap();
        j.save(&journal).unwrap();
        assert_eq!(Journal::decode(&j.load().unwrap().unwrap()), Ok(journal));
        assert!(!d.join("journal.tmp").exists());
        j.clear().unwrap();
        j.clear().unwrap();
        assert_eq!(j.load().unwrap(), None);
        fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn the_record_outlives_the_journal() {
        let d = dir("record");
        let mut j = FileJournal::open(&d).unwrap();
        assert_eq!(j.record().unwrap(), None);
        let mut record = Record::default();
        record.tunnel = 9;
        j.keep(&record).unwrap();
        j.clear().unwrap();
        let mut j = FileJournal::open(&d).unwrap();
        assert_eq!(Record::decode(&j.record().unwrap().unwrap()), Ok(record));
        fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn a_writable_directory_or_a_linked_journal_is_refused() {
        let d = dir("perm");
        fs::set_permissions(&d, fs::Permissions::from_mode(0o777)).unwrap();
        assert!(FileJournal::open(&d).is_err(), "others may write it");
        fs::set_permissions(&d, fs::Permissions::from_mode(0o700)).unwrap();
        std::os::unix::fs::symlink("/etc/hosts", d.join(NAME)).unwrap();
        let mut j = FileJournal::open(&d).unwrap();
        assert!(j.load().is_err(), "a link is never followed");
        fs::remove_dir_all(&d).unwrap();
    }
}
