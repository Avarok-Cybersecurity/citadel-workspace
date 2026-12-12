//! Moving the files a browser kept while its in-page agent was in use to the installed agent
//! (citadel-internal-service docs/AGENT-HANDOVER.md, "Files").
//!
//! The page carries each file between the two, after the accounts: the in-page agent's standby
//! lists, reads and removes; the installed agent takes. A file is named by what it is to an
//! account, never by a path either side would open. None of these belongs to a session: `cid` is
//! always 0.

use crate::bytes_debug_fmt;
use custom_debug::Debug;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[cfg(feature = "typescript")]
use ts_rs::TS;

/// Which file.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq, Hash)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum KeptFileName {
    /// One the account `cid` received: `entry` is its record in the account's ledger, which
    /// both agents read. Opaque to the page.
    Received {
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        entry: String,
    },
    /// An object held for the peer `owner_cid`, at `path` of that peer's virtual filesystem. It
    /// stays sealed under its owner's keys.
    Held {
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        owner_cid: u64,
        path: String,
    },
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct KeptFile {
    pub name: KeptFileName,
    /// What a received file is called on disk.
    pub file_name: String,
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub size: u64,
    /// When it was stored, Unix milliseconds. Both agents read one computer's clock, so the
    /// newer of two objects at one path is the one stored last.
    #[cfg_attr(feature = "typescript", ts(type = "bigint | null"))]
    pub stored_at_ms: Option<u64>,
    /// What is kept beside a held object; `None` for a received file.
    #[cfg_attr(feature = "typescript", ts(type = "Uint8Array | null"))]
    #[debug(skip)]
    #[serde(with = "crate::wire_bytes::option")]
    pub record: Option<Vec<u8>>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum KeptFilesStep {
    /// Every file to move. Answered with `Files`.
    List,
    /// Up to `max_len` bytes at `offset`. Answered with `Chunk`.
    Read {
        name: KeptFileName,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        offset: u64,
        max_len: u32,
    },
    /// The next bytes of `file`, in order from 0, with its digest beside the first of them.
    /// Answered with `Taken`.
    Take {
        file: KeptFile,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        offset: u64,
        #[debug(with = bytes_debug_fmt)]
        #[cfg_attr(feature = "typescript", ts(type = "Uint8Array"))]
        #[serde(with = "crate::wire_bytes")]
        data: Vec<u8>,
        #[cfg_attr(feature = "typescript", ts(type = "Uint8Array | null"))]
        #[serde(with = "crate::wire_bytes::option")]
        sha256: Option<Vec<u8>>,
    },
    /// Removes a file the other agent has. Answered with `Removed`.
    Remove {
        name: KeptFileName,
        because: KeptFileSettled,
    },
}

/// Why a file is no longer needed where it was.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum KeptFileSettled {
    /// The installed agent stored it, read it back, and this is the digest of what it read. The
    /// in-page agent removes its own only if the digests are the same.
    Copied {
        #[cfg_attr(feature = "typescript", ts(type = "Uint8Array"))]
        #[serde(with = "crate::wire_bytes")]
        #[debug(with = bytes_debug_fmt)]
        sha256: Vec<u8>,
    },
    /// The installed agent holds an object its owner stored at the same path later.
    Replaced,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum KeptFileTaken {
    /// The next bytes are wanted.
    More,
    /// Done with: the in-page agent may remove it.
    Settled(KeptFileSettled),
    /// Not taken: no account here received it. It stays where it is.
    Unknown,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum KeptFilesAnswer {
    Files(Vec<KeptFile>),
    Chunk {
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        total_size: u64,
        #[debug(with = bytes_debug_fmt)]
        #[cfg_attr(feature = "typescript", ts(type = "Uint8Array"))]
        #[serde(with = "crate::wire_bytes")]
        data: Vec<u8>,
        /// The whole file's digest, beside its first bytes.
        #[cfg_attr(feature = "typescript", ts(type = "Uint8Array | null"))]
        #[serde(with = "crate::wire_bytes::option")]
        sha256: Option<Vec<u8>>,
    },
    Taken(KeptFileTaken),
    Removed,
    /// The step was not done: why, in words.
    Failed(String),
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct KeptFiles {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub request_id: Option<Uuid>,
    pub answer: KeptFilesAnswer,
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::InternalServiceRequest;

    /// The agent's socket is JSON and its TCP connector bincode2; a step survives both.
    #[test]
    fn a_step_crosses_both_wires() {
        let step = KeptFilesStep::Take {
            file: KeptFile {
                name: KeptFileName::Received {
                    cid: u64::MAX,
                    entry: "received:9:/a.txt".into(),
                },
                file_name: "a.txt".into(),
                size: 3,
                stored_at_ms: None,
                record: Some(vec![1, 2]),
            },
            offset: 0,
            data: vec![7, 8, 9],
            sha256: None,
        };
        let request = InternalServiceRequest::KeptFiles {
            request_id: Uuid::new_v4(),
            step: step.clone(),
        };
        let json = serde_json::to_string(&request).unwrap();
        let binary = bincode2::serialize(&request).unwrap();
        let read = [
            serde_json::from_str(&json).unwrap(),
            bincode2::deserialize(&binary).unwrap(),
        ];
        for request in read {
            let InternalServiceRequest::KeptFiles { step: read, .. } = request else {
                panic!("read as another request: {request:?}");
            };
            assert_eq!(read, step);
        }
    }
}
