use super::*;
use std::sync::{Arc, Mutex};

const DAY: Duration = Duration::from_secs(SECS_PER_DAY);
const KEEPING: Keeping = Keeping {
    days: 3,
    most_bytes: 100_000,
};

#[derive(Default)]
struct Disk {
    files: BTreeMap<u64, String>,
    broken: bool,
}

#[derive(Clone, Default)]
struct Shared(Arc<Mutex<Disk>>);

impl Shared {
    fn log(&self, keeping: Keeping, now: Duration) -> ConnectionLog {
        ConnectionLog::open(Box::new(self.clone()), keeping, now).unwrap()
    }

    fn breaks(&self, broken: bool) {
        self.0.lock().unwrap().broken = broken;
    }

    fn days(&self) -> Vec<u64> {
        self.0.lock().unwrap().files.keys().copied().collect()
    }

    fn lines(&self, day: u64) -> usize {
        self.0.lock().unwrap().files[&day].lines().count()
    }
}

impl RecordFiles for Shared {
    fn days(&self) -> io::Result<Vec<u64>> {
        Ok(self.days())
    }

    fn read(&self, day: u64) -> io::Result<String> {
        Ok(self.0.lock().unwrap().files[&day].clone())
    }

    fn append(&mut self, day: u64, text: &str) -> io::Result<()> {
        let mut disk = self.0.lock().unwrap();
        if disk.broken {
            return Err(io::Error::other("no space left"));
        }
        disk.files.entry(day).or_default().push_str(text);
        Ok(())
    }

    fn delete(&mut self, day: u64) -> io::Result<()> {
        drop(self.0.lock().unwrap().files.remove(&day));
        Ok(())
    }
}

fn record(day: u64, member: u64) -> ConnectionRecord {
    ConnectionRecord {
        start: day * SECS_PER_DAY,
        end: day * SECS_PER_DAY + 1,
        member,
        protocol: 6,
        destination: [93, 184, 216, 34].into(),
        port: 443,
        sent: 1,
        received: 2,
    }
}

/// Control: never sweep, and the first day stays.
#[test]
fn a_day_is_deleted_by_itself_once_it_is_as_old_as_stated() {
    let disk = Shared::default();
    let mut log = disk.log(KEEPING, DAY * 10);
    log.write(vec![record(10, 7), record(11, 7)], DAY * 11);
    assert_eq!((disk.days(), disk.lines(10)), (vec![10, 11], 3));
    log.write(vec![], DAY * 12);
    assert_eq!(disk.days(), [10, 11]);
    log.write(vec![], DAY * 13);
    assert_eq!(disk.days(), [11]);
    drop(log);
    drop(disk.log(KEEPING, DAY * 20));
    assert!(disk.days().is_empty(), "swept at the start too");
}

#[test]
fn a_longer_time_reaches_back_to_no_file() {
    let disk = Shared::default();
    disk.log(KEEPING, DAY * 10)
        .write(vec![record(10, 7)], DAY * 10);
    let longer = Keeping {
        days: 300,
        ..KEEPING
    };
    let mut log = disk.log(longer, DAY * 12);
    log.write(vec![record(12, 7)], DAY * 13);
    assert_eq!(disk.days(), [12]);
}

/// Control: drop what a failed write held, and the file has one line less.
#[test]
fn a_write_that_fails_stops_everybody_recorded_and_loses_nothing() {
    let disk = Shared::default();
    let mut log = disk.log(KEEPING, DAY * 10);
    assert_eq!(log.records(7), Ok(()));
    disk.breaks(true);
    log.write(vec![record(10, 7)], DAY * 10);
    assert_eq!(log.records(8), Err(CannotRecord::WriteFailed));
    disk.breaks(false);
    log.write(vec![record(10, 8)], DAY * 10);
    assert_eq!((log.records(8), disk.lines(10)), (Ok(()), 4));
}

/// Control: forget the lines found at the start, and the member may go on.
#[test]
fn a_member_with_its_share_stops_alone_also_after_a_restart() {
    let disk = Shared::default();
    let mut log = disk.log(KEEPING, DAY * 10);
    log.write(vec![record(10, 7); 1_000], DAY * 10);
    for log in [log, disk.log(KEEPING, DAY * 10)] {
        assert_eq!(log.records(7), Err(CannotRecord::MemberFull));
        assert_eq!(log.records(8), Ok(()));
    }
}

#[test]
fn what_waits_is_written_when_the_exit_stops() {
    let disk = Shared::default();
    let mut log = disk.log(KEEPING, DAY * 10);
    disk.breaks(true);
    log.write(vec![record(10, 7)], DAY * 10);
    disk.breaks(false);
    drop(log);
    assert_eq!(disk.lines(10), 3);
}
