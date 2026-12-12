use super::*;
use crate::kernel::files::staged::Reservation;
use citadel_user::backend::file_io::AsyncStreamWriter;
use citadel_user::misc::AccountError;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

/// Takes every byte and keeps none: the table never looks at a file's contents.
struct Nowhere;

#[async_trait::async_trait]
impl AsyncStreamWriter for Nowhere {
    async fn write_chunk(&mut self, _data: &[u8]) -> Result<(), AccountError> {
        Ok(())
    }
    async fn finish(self: Box<Self>) -> Result<(), AccountError> {
        Ok(())
    }
}

fn upload(total: u64, received: u64, in_flight: &Arc<AtomicU64>) -> StagedUpload {
    let (reservation, _) = Reservation::new(in_flight.clone(), total - received);
    let path = PathBuf::from("/root/u/f.bin");
    let dir = PathBuf::from("/root/u");
    StagedUpload {
        file: Some(StagedFile::new(dir, path, Box::new(Nowhere), reservation)),
        total,
        received,
        started: Instant::now(),
    }
}

#[test]
fn the_first_chunk_starts_at_zero() {
    assert_eq!(plan_chunk(None, 0, 10, 30), ChunkPlan::Start);
    assert!(matches!(plan_chunk(None, 10, 10, 30), ChunkPlan::Refuse(_)));
}

#[test]
fn a_later_chunk_lands_only_where_the_last_one_ended() {
    let in_flight = Arc::new(AtomicU64::new(0));
    let u = upload(30, 10, &in_flight);
    assert_eq!(plan_chunk(Some(&u), 10, 10, 30), ChunkPlan::Append);
    assert!(matches!(
        plan_chunk(Some(&u), 0, 10, 30),
        ChunkPlan::Refuse(_)
    ));
    assert!(matches!(
        plan_chunk(Some(&u), 20, 10, 30),
        ChunkPlan::Refuse(_)
    ));
    assert!(matches!(
        plan_chunk(Some(&u), 10, 10, 31),
        ChunkPlan::Refuse(_)
    ));
}

#[test]
fn a_chunk_cannot_overrun_the_file_or_the_limits() {
    assert!(matches!(plan_chunk(None, 0, 31, 30), ChunkPlan::Refuse(_)));
    assert!(matches!(
        plan_chunk(None, 0, MAX_STAGE_CHUNK_BYTES + 1, u64::MAX),
        ChunkPlan::Refuse(_)
    ));
    assert!(matches!(
        plan_chunk(None, 0, 10, MAX_STAGED_UPLOAD_BYTES + 1),
        ChunkPlan::Refuse(_)
    ));
    assert!(matches!(plan_chunk(None, 0, 0, 30), ChunkPlan::Refuse(_)));
    assert!(matches!(plan_chunk(None, 0, 1, 0), ChunkPlan::Refuse(_)));
    assert_eq!(plan_chunk(None, 0, 0, 0), ChunkPlan::Start, "an empty file");
    assert_eq!(
        plan_chunk(None, 0, 10, MAX_STAGED_UPLOAD_BYTES),
        ChunkPlan::Start
    );
}

#[test]
fn a_chunk_is_refused_while_the_previous_one_is_written() {
    let in_flight = Arc::new(AtomicU64::new(0));
    let mut u = upload(30, 10, &in_flight);
    u.file = None;
    assert!(matches!(
        plan_chunk(Some(&u), 10, 10, 30),
        ChunkPlan::Refuse(_)
    ));
}

#[test]
fn only_a_complete_upload_can_be_sent() {
    let in_flight = Arc::new(AtomicU64::new(0));
    let mut t = StagedUploads::default();
    let (part, done) = (Uuid::new_v4(), Uuid::new_v4());
    assert!(t.insert(part, upload(30, 10, &in_flight)).is_ok());
    assert!(t.insert(done, upload(30, 30, &in_flight)).is_ok());
    assert!(t.take_complete(&part).is_err());
    assert!(t.take_complete(&done).is_ok());
    assert!(t.take_complete(&done).is_err(), "taken once");
    assert!(t.take_complete(&Uuid::new_v4()).is_err());
}

#[test]
fn an_id_in_use_is_not_replaced() {
    let in_flight = Arc::new(AtomicU64::new(0));
    let mut t = StagedUploads::default();
    let id = Uuid::new_v4();
    assert!(t.insert(id, upload(30, 10, &in_flight)).is_ok());
    assert!(t.insert(id, upload(30, 0, &in_flight)).is_err());
    assert_eq!(t.get(&id).map(|u| u.received), Some(10));
}

#[tokio::test]
async fn the_reservation_shrinks_as_bytes_land_and_returns_the_rest_on_drop() {
    let in_flight = Arc::new(AtomicU64::new(0));
    let mut u = upload(30, 0, &in_flight);
    u.file.as_mut().unwrap().append(&[0; 10]).await.unwrap();
    assert_eq!(in_flight.load(Ordering::SeqCst), 20);
    drop(u);
    assert_eq!(in_flight.load(Ordering::SeqCst), 0);
}

#[test]
fn a_stale_upload_is_pruned_and_its_bytes_returned() {
    let in_flight = Arc::new(AtomicU64::new(0));
    let mut t = StagedUploads::default();
    let id = Uuid::new_v4();
    assert!(t.insert(id, upload(30, 10, &in_flight)).is_ok());
    let later = Instant::now() + Duration::from_secs(601);
    let stale = t.prune(later, Duration::from_secs(600));
    assert_eq!(stale.len(), 1);
    assert_eq!(stale[0].dir, PathBuf::from("/root/u"));
    drop(stale);
    assert!(t.get(&id).is_none());
    assert_eq!(in_flight.load(Ordering::SeqCst), 0);
}

#[test]
fn a_deleted_account_gives_up_every_upload() {
    let in_flight = Arc::new(AtomicU64::new(0));
    let mut t = StagedUploads::default();
    for received in [0, 30] {
        let added = t.insert(Uuid::new_v4(), upload(30, received, &in_flight));
        assert!(added.is_ok());
    }
    assert_eq!(t.take_all().len(), 2);
    assert!(t.take_all().is_empty());
}
