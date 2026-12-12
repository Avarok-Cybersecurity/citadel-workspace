//! Which pulled files a session may read into the page, and where each read is.
//!
//! `ReadPulledFileChunk` hands a pulled file's bytes to the page. The page never
//! names a local path: a completed `DownloadFile` pull records
//! `(peer_cid, virtual_directory) -> saved path` on its session (the tick task's
//! `on_pulled` hook, responses/object_transfer_handle.rs), and a read names the
//! file the same way it was pulled. Anything not recorded was never pulled here.
//!
//! A record lives for the same window and under the same cap as a picked file
//! (kernel/picked_files.rs), and with its session. Pulling the same file again
//! replaces it. Reads go in order: offset 0 (re)starts a read, any other offset
//! must be where the previous chunk ended. One read is in flight per record at
//! a time, and a re-pull starts a new generation, so two reads (or a read and a
//! re-pull) cannot interleave chunks of two files.
//!
//! The record also holds the file's identity at completion
//! (requests/file/file_identity.rs): the folder is shared, the file is not.
//!
//! A chat file the session accepted is held in a table of its own
//! (`Connection::received_reads`, Retention::Session), loaded from the account's
//! store (kernel/received_files.rs) when the agent has restarted since: RE-VFS
//! pulls never evict it, and it does not expire.
//!
//! Pure: the disk read, and confining the saved path to the agent's transfer
//! root, are requests/file/read_pulled.rs.

use crate::kernel::picked_files::PICKED_FILE_TTL;
use crate::kernel::requests::file::file_identity::FileIdentity;
use citadel_internal_service_types::ObjectId;
use std::collections::HashMap;
use std::path::PathBuf;
use web_time::{Duration, Instant};

/// The most one `ReadPulledFileChunk` may ask for; a larger `max_len` is refused.
pub const MAX_READ_CHUNK_BYTES: u32 = 1024 * 1024;

/// How long a read may hold its record before it is taken as abandoned. One
/// chunk is at most `MAX_READ_CHUNK_BYTES` from local disk, so a read still
/// running after this is not coming back.
pub const READ_IN_FLIGHT_TIMEOUT: Duration = Duration::from_secs(30);

/// How a read names a pulled file: as its `DownloadFile` did.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct PulledKey {
    pub peer_cid: Option<u64>,
    pub virtual_directory: PathBuf,
    /// The transfer that brought a received file, when the reader says: two files may have been
    /// received at one path, one after the other. `None` for a pull.
    pub transfer: Option<ObjectId>,
}

impl PulledKey {
    /// The same name for a pulled file, which no transfer tells apart.
    pub fn of_pull(&self) -> Self {
        Self {
            transfer: None,
            ..self.clone()
        }
    }
}

/// How long a record may be read.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Retention {
    /// A RE-VFS pull: the picked-file window, `PICKED_FILE_TTL`.
    PullWindow,
    /// A chat file this session accepted: as long as the session.
    Session,
}

#[derive(Debug)]
struct PulledRead {
    file: Recorded,
    retention: Retention,
    recorded_at: Instant,
    generation: u64,
    /// Where the previous chunk ended; `None` before the first read.
    next_offset: Option<u64>,
    /// When the read now holding this record began.
    in_flight_since: Option<Instant>,
}

/// What one read may open, and which record it settles.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReadTicket {
    pub file: Recorded,
    pub generation: u64,
}

/// The file a record names, as the agent saved and identified it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Recorded {
    pub saved: PathBuf,
    pub identity: FileIdentity,
    /// The transfer that brought it; `None` for a RE-VFS pull, and for a file an agent recorded
    /// before it kept this.
    pub transfer: Option<ObjectId>,
}

impl Recorded {
    /// Whether this is the file `transfer` brought, as far as both are known. A path alone does
    /// not say so: a person may delete a file, and the next of its name is kept in its place.
    pub fn came_by(&self, transfer: Option<ObjectId>) -> bool {
        match (self.transfer, transfer) {
            (Some(came), Some(asked)) => came == asked,
            _ => true,
        }
    }
}

#[derive(Debug)]
pub struct PulledReads {
    entries: HashMap<PulledKey, PulledRead>,
    next_generation: u64,
    capacity: usize,
}

impl PulledReads {
    /// A table holding at most `capacity` records, the oldest evicted first.
    pub fn new(capacity: usize) -> Self {
        Self {
            entries: HashMap::new(),
            next_generation: 0,
            capacity,
        }
    }

    /// Whether `key` is recorded here.
    pub fn holds(&self, key: &PulledKey) -> bool {
        self.entries.contains_key(key)
    }

    /// The file recorded under `key`, while it may still be read.
    pub fn recorded(&self, key: &PulledKey, now: Instant) -> Option<Recorded> {
        let read = self.entries.get(key).filter(|read| !read.expired(now))?;
        Some(read.file.clone())
    }

    /// Records the file a completed pull or reception saved, sweeping expired
    /// records and evicting the oldest past the cap.
    pub fn record(&mut self, key: PulledKey, file: Recorded, retention: Retention, now: Instant) {
        self.entries.retain(|_, read| !read.expired(now));
        self.next_generation = self.next_generation.wrapping_add(1);
        self.entries.insert(
            key,
            PulledRead {
                file,
                retention,
                recorded_at: now,
                generation: self.next_generation,
                next_offset: None,
                in_flight_since: None,
            },
        );
        while self.entries.len() > self.capacity {
            let oldest = self
                .entries
                .iter()
                .min_by_key(|(_, read)| read.recorded_at)
                .map(|(key, _)| key.clone());
            match oldest {
                Some(key) => {
                    self.entries.remove(&key);
                }
                None => break,
            }
        }
    }

    /// What a read at `offset` of at most `max_len` bytes may open. The record
    /// is held until `settle` names the ticket's generation.
    pub fn begin_read(
        &mut self,
        key: &PulledKey,
        offset: u64,
        max_len: u32,
        now: Instant,
    ) -> Result<ReadTicket, String> {
        if max_len == 0 || max_len > MAX_READ_CHUNK_BYTES {
            return Err(format!(
                "max_len must be between 1 and {MAX_READ_CHUNK_BYTES} bytes, not {max_len}"
            ));
        }
        let read = self.entries.get_mut(key).ok_or_else(|| {
            format!(
                "{} has not been pulled to this agent by this session; pull it first (DownloadFile)",
                key.virtual_directory.display()
            )
        })?;
        if read.expired(now) {
            return Err(format!(
                "the pull of {} has expired; pull it again (DownloadFile)",
                key.virtual_directory.display()
            ));
        }
        if offset != 0 && read.next_offset != Some(offset) {
            return Err(match read.next_offset {
                Some(next) => {
                    format!("offset {offset} is out of order: the next chunk is at {next}")
                }
                None => format!("offset {offset} is out of order: a read starts at 0"),
            });
        }
        if let Some(since) = read.in_flight_since {
            if now.duration_since(since) < READ_IN_FLIGHT_TIMEOUT {
                return Err(format!(
                    "a read of {} is already in progress; wait for its answer",
                    key.virtual_directory.display()
                ));
            }
        }
        read.in_flight_since = Some(now);
        Ok(ReadTicket {
            file: read.file.clone(),
            generation: read.generation,
        })
    }

    /// Releases the record a ticket of `generation` holds, noting `landed`
    /// (offset, length) when the read succeeded. A ticket from before a re-pull
    /// touches nothing.
    pub fn settle(&mut self, key: &PulledKey, generation: u64, landed: Option<(u64, usize)>) {
        let Some(read) = self.entries.get_mut(key) else {
            return;
        };
        if read.generation != generation {
            return;
        }
        read.in_flight_since = None;
        if let Some((offset, len)) = landed {
            read.next_offset = offset.checked_add(len as u64);
        }
    }
}

impl PulledRead {
    fn expired(&self, now: Instant) -> bool {
        match self.retention {
            Retention::PullWindow => now.duration_since(self.recorded_at) >= PICKED_FILE_TTL,
            Retention::Session => false,
        }
    }
}

/// How many bytes a read at `offset` of a `total`-byte file returns, or why it is refused. A file
/// may be of any size: one chunk is all either side holds, and how much a page gathers is the
/// page's to bound.
pub fn plan_chunk(total: u64, offset: u64, max_len: u32) -> Result<usize, String> {
    // An empty file is read whole by one empty chunk at 0; otherwise the end of
    // the file is past it.
    if offset > total || (offset == total && total > 0) {
        return Err(format!(
            "offset {offset} is past the end of the {total} byte file"
        ));
    }
    let len = (total - offset).min(u64::from(max_len));
    usize::try_from(len).map_err(|_| format!("a {len} byte chunk does not fit in memory"))
}

#[cfg(test)]
#[path = "pulled_reads_tests.rs"]
mod tests;
