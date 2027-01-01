use super::*;
use crate::vpn::mem_disk::Disk;

const DAY: Duration = Duration::from_secs(SECS_PER_DAY);
const KEEPING: Keeping = Keeping {
    days: 3,
    most_bytes: 100_000,
};

impl Disk {
    fn log(&self, keeping: Keeping, now: Duration) -> ConnectionLog {
        ConnectionLog::open(Box::new(self.clone()), keeping, now)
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
    let disk = Disk::default();
    let mut log = disk.log(KEEPING, DAY * 10);
    log.write(vec![record(10, 7), record(11, 7)], DAY * 11);
    assert_eq!((disk.days(), disk.lines(10).len()), (vec![10, 11], 3));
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
    let disk = Disk::default();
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
    let disk = Disk::default();
    let mut log = disk.log(KEEPING, DAY * 10);
    assert_eq!(log.verdict().of(7), Ok(()));
    disk.breaks(true);
    log.write(vec![record(10, 7)], DAY * 10);
    assert_eq!(log.verdict().of(8), Err(CannotRecord::WriteFailed));
    disk.breaks(false);
    log.write(vec![record(10, 8)], DAY * 10);
    assert_eq!((log.verdict().of(8), disk.lines(10).len()), (Ok(()), 4));
}

/// Control: forget the lines found at the start, and the member may go on.
#[test]
fn a_member_with_its_share_stops_alone_also_after_a_restart() {
    let disk = Disk::default();
    let mut log = disk.log(KEEPING, DAY * 10);
    log.write(vec![record(10, 7); 1_000], DAY * 10);
    for log in [log, disk.log(KEEPING, DAY * 10)] {
        assert_eq!(log.verdict().of(7), Err(CannotRecord::MemberFull));
        assert_eq!(log.verdict().of(8), Ok(()));
    }
}

#[test]
fn what_waits_is_written_when_the_exit_stops() {
    let disk = Disk::default();
    let mut log = disk.log(KEEPING, DAY * 10);
    disk.breaks(true);
    log.write(vec![record(10, 7)], DAY * 10);
    disk.breaks(false);
    drop(log);
    assert_eq!(disk.lines(10).len(), 3);
}

/// Control: measure at the start alone, and nobody is recorded again.
#[test]
fn a_folder_that_cannot_be_read_at_the_start_is_tried_again() {
    let disk = Disk::default();
    disk.log(KEEPING, DAY * 10)
        .write(vec![record(10, 7); 1_000], DAY * 10);
    disk.breaks(true);
    let mut log = disk.log(KEEPING, DAY * 10);
    assert_eq!(log.verdict().of(8), Err(CannotRecord::WriteFailed));
    disk.breaks(false);
    log.write(vec![], DAY * 10);
    assert_eq!(log.verdict().of(8), Ok(()));
    assert_eq!(log.verdict().of(7), Err(CannotRecord::MemberFull));
}

/// A full disk makes a day's file and takes no byte of it. Control: take the empty file for one
/// begun, and it has no first line and is never deleted.
#[test]
fn a_file_left_empty_is_begun_anew() {
    let disk = Disk::default();
    disk.put(10, "");
    let mut log = disk.log(KEEPING, DAY * 10);
    assert!(disk.days().is_empty());
    log.write(vec![record(10, 7)], DAY * 10);
    assert_eq!(disk.lines(10).len(), 3, "two lines before the record");
    log.write(vec![], DAY * 20);
    assert!(disk.days().is_empty());
}
