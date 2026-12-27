//! What a shared folder holds and how fast it talks.

/// `for_topic` is what an app's store and topic allow; make them smaller to leave the store room
/// for other data.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Limits {
    /// The largest file. At a topic's 16 KiB four times a second, 1 MiB takes a member 16 s.
    pub max_file_bytes: usize,
    /// All files together. An app's whole store on a member's machine is 4 MiB.
    pub max_total_bytes: usize,
    /// Files, directories and remembered deletions.
    pub max_entries: usize,
    /// The manifest's `limits.topics.max_msg_bytes`, at least
    /// [`MIN_MESSAGE_BYTES`](super::MIN_MESSAGE_BYTES).
    pub max_message_bytes: usize,
    /// The manifest's `limits.topics.max_msgs_per_s`, less what the app publishes there itself.
    pub messages_per_s: u32,
}

impl Limits {
    pub const fn for_topic(max_message_bytes: usize, messages_per_s: u32) -> Limits {
        Limits {
            max_file_bytes: 1024 * 1024,
            max_total_bytes: 3 * 1024 * 1024,
            max_entries: 2048,
            max_message_bytes,
            messages_per_s,
        }
    }
}
