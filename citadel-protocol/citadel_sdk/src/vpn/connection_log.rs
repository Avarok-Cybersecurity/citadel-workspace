//! The connection records of an exit on its disk (docs/plans/vpn/19-connection-records.md §19.6
//! to §19.8): one file a day, deleted once it is as old as the operator stated, and whether each
//! member's connections can go on being recorded. The disk is behind [`RecordFiles`].

use citadel_vpn::connection_record::{first_line, kept_on, ConnectionRecord};
use citadel_vpn::exit_records::SECS_PER_DAY;
use citadel_vpn::record_space::{RecordSpace, Share, Shares};
use std::collections::BTreeMap;
use std::io;
use std::time::Duration;

/// The day files, each named by its day since the Unix epoch.
pub trait RecordFiles: Send {
    fn days(&self) -> io::Result<Vec<u64>>;
    /// Hands each line of `day`'s file to `each`, its end included.
    fn read(&self, day: u64, each: &mut dyn FnMut(&str)) -> io::Result<()>;
    /// Adds `text` to `day`'s file, made if there is none: all of it, or on an error nothing.
    fn append(&mut self, day: u64, text: &str) -> io::Result<()>;
    fn delete(&mut self, day: u64) -> io::Result<()>;
}

/// What an operator states about the records it keeps (§19.5).
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct Keeping {
    pub days: u16,
    pub most_bytes: u64,
}

/// Why a member's connections cannot be recorded, so it is not served while they would be.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum CannotRecord {
    /// The last write failed.
    WriteFailed,
    /// The records take all the operator allows.
    Full,
    /// This member's records take the share one member may have.
    MemberFull,
}

/// Who can be recorded, as the disk last answered.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Verdict {
    failed: bool,
    shares: Shares,
}

impl Verdict {
    /// Whether `member`'s connections can be recorded.
    pub fn of(&self, member: u64) -> Result<(), CannotRecord> {
        if self.failed {
            return Err(CannotRecord::WriteFailed);
        }
        match self.shares.room(member) {
            Share::Left => Ok(()),
            Share::Full => Err(CannotRecord::Full),
            Share::MemberFull => Err(CannotRecord::MemberFull),
        }
    }
}

pub struct ConnectionLog {
    files: Box<dyn RecordFiles>,
    keeping: Keeping,
    space: RecordSpace,
    /// How each day's file begins, which says the days it was begun under.
    begins: BTreeMap<u64, String>,
    /// What a write that failed left to be written.
    waiting: Vec<ConnectionRecord>,
    /// Whether what the files take is known.
    measured: bool,
    failed: bool,
}

impl ConnectionLog {
    /// Measures the files there are, and deletes those too old by `now`. Where that fails nobody
    /// can be recorded, and the next [`write`](Self::write) tries again.
    pub fn open(files: Box<dyn RecordFiles>, keeping: Keeping, now: Duration) -> Self {
        let mut log = Self {
            files,
            keeping,
            space: RecordSpace::new(keeping.most_bytes),
            begins: BTreeMap::new(),
            waiting: Vec::new(),
            measured: false,
            failed: false,
        };
        log.write(Vec::new(), now);
        log
    }

    fn measure(&mut self) -> io::Result<()> {
        self.space = RecordSpace::new(self.keeping.most_bytes);
        self.begins.clear();
        for day in self.files.days()? {
            let (space, mut begins) = (&mut self.space, None);
            self.files.read(day, &mut |line| {
                space.wrote(day, member_of(line), line.len());
                let _ = begins.get_or_insert_with(|| line.to_owned());
            })?;
            match begins {
                Some(begins) => drop(self.begins.insert(day, begins)),
                // Its first write failed. Left there, it would get no first line and stay for ever.
                None => self.files.delete(day)?,
            }
        }
        self.measured = true;
        Ok(())
    }

    /// Writes `due` and what waits. What cannot be written waits on, and is tried again at the
    /// next call.
    pub fn write(&mut self, due: Vec<ConnectionRecord>, now: Duration) {
        self.waiting.extend(due);
        let done = self.try_all(now);
        if let Err(why) = &done {
            if !self.failed {
                log::error!(target: "citadel", "vpn exit: connection records are not written, and nobody who is recorded is served: {why}");
            }
        } else if self.failed {
            log::info!(target: "citadel", "vpn exit: connection records are written again");
        }
        self.failed = done.is_err();
    }

    pub fn verdict(&self) -> Verdict {
        Verdict {
            failed: self.failed,
            shares: self.space.shares(),
        }
    }

    fn try_all(&mut self, now: Duration) -> io::Result<()> {
        if !self.measured {
            self.measure()?;
        }
        self.sweep(now)?;
        self.write_waiting()
    }

    fn write_waiting(&mut self) -> io::Result<()> {
        let mut days: BTreeMap<u64, Vec<ConnectionRecord>> = BTreeMap::new();
        for record in &self.waiting {
            days.entry(record.day()).or_default().push(*record);
        }
        for (day, records) in days {
            let first = match self.begins.contains_key(&day) {
                true => String::new(),
                false => first_line(self.keeping.days),
            };
            let lines: Vec<_> = records
                .iter()
                .map(|r| (r.member, format!("{r}\n")))
                .collect();
            let mut text = first.clone();
            text.extend(lines.iter().map(|(_, line)| line.as_str()));
            self.files.append(day, &text)?;
            self.waiting.retain(|record| record.day() != day);
            if !first.is_empty() {
                self.space.wrote(day, None, first.len());
                drop(self.begins.insert(day, first));
            }
            for (member, line) in lines {
                self.space.wrote(day, Some(member), line.len());
            }
        }
        Ok(())
    }

    /// Deletes each file that is as old as it may get. One whose beginning is not ours is left.
    fn sweep(&mut self, now: Duration) -> io::Result<()> {
        let today = now.as_secs() / SECS_PER_DAY;
        let old = |(day, begins): (&u64, &String)| {
            (kept_on(today, *day, begins, self.keeping.days) == Some(false)).then_some(*day)
        };
        for day in self.begins.iter().filter_map(old).collect::<Vec<_>>() {
            self.files.delete(day)?;
            self.space.deleted(day);
            drop(self.begins.remove(&day));
        }
        Ok(())
    }
}

/// The member whose line `line` is; `None` for a first line.
fn member_of(line: &str) -> Option<u64> {
    line.split('\t').nth(2)?.parse().ok()
}

impl Drop for ConnectionLog {
    /// The exit stops: what still waits gets its last try.
    fn drop(&mut self) {
        if !self.waiting.is_empty() && self.write_waiting().is_err() {
            let lost = self.waiting.len();
            log::error!(target: "citadel", "vpn exit: {lost} connection records could not be written and are lost");
        }
    }
}

#[cfg(test)]
#[path = "connection_log_tests.rs"]
mod tests;
