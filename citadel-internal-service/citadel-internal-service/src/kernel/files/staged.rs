//! A file being staged: filled in order, whole once it holds the bytes it was begun for.

use citadel_user::backend::file_io::AsyncStreamWriter;
use parking_lot::Mutex;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

/// Bytes promised to an upload but not yet stored, counted against the room there is with what
/// is stored. Shrinks as chunks land; whatever is left is returned on drop.
pub struct Reservation {
    in_flight: Arc<AtomicU64>,
    remaining: u64,
}

impl Reservation {
    /// Reserves `bytes`, and says how many were promised to others already.
    pub fn new(in_flight: Arc<AtomicU64>, bytes: u64) -> (Self, u64) {
        let promised = in_flight.fetch_add(bytes, Ordering::SeqCst);
        let remaining = bytes;
        (
            Self {
                in_flight,
                remaining,
            },
            promised,
        )
    }

    fn landed(&mut self, bytes: u64) {
        let bytes = bytes.min(self.remaining);
        self.in_flight.fetch_sub(bytes, Ordering::SeqCst);
        self.remaining -= bytes;
    }
}

impl Drop for Reservation {
    fn drop(&mut self) {
        self.in_flight.fetch_sub(self.remaining, Ordering::SeqCst);
    }
}

/// One staged file, alone in a directory of its own.
pub struct StagedFile {
    pub dir: PathBuf,
    pub path: PathBuf,
    /// `None` once the file is whole. The lock only makes the upload table shareable.
    writer: Mutex<Option<Box<dyn AsyncStreamWriter>>>,
    reservation: Reservation,
}

impl StagedFile {
    pub(crate) fn new(
        dir: PathBuf,
        path: PathBuf,
        writer: Box<dyn AsyncStreamWriter>,
        reservation: Reservation,
    ) -> Self {
        Self {
            dir,
            path,
            writer: Mutex::new(Some(writer)),
            reservation,
        }
    }

    /// Adds `data`, and closes the file when those are its last bytes.
    pub(crate) async fn append(&mut self, data: &[u8]) -> Result<(), String> {
        let mut writer = self
            .writer
            .get_mut()
            .take()
            .ok_or("the staged file is already whole")?;
        writer
            .write_chunk(data)
            .await
            .map_err(|e| e.into_string())?;
        self.reservation.landed(data.len() as u64);
        match self.reservation.remaining {
            0 => writer.finish().await.map_err(|e| e.into_string()),
            _ => {
                *self.writer.get_mut() = Some(writer);
                Ok(())
            }
        }
    }

    /// Lets the file go, so its directory can be removed.
    pub(crate) async fn give_up(self) {
        let writer = self.writer.into_inner();
        if let Some(writer) = writer {
            // The directory is removed next, with whatever this could not.
            let _left_for_the_removal = writer.abort().await;
        }
    }
}
