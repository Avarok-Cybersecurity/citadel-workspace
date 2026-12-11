//! Moving the conversations a browser kept while its in-page agent was in use to the installed
//! agent (citadel-internal-service docs/AGENT-HANDOVER.md, "Conversations").
//!
//! The page carries each conversation's stored records between the two, after the accounts: the
//! in-page agent's standby lists, reads and removes; the installed agent takes, and merges them
//! into what it has. What a record says is the agents' own to read: to the page it is bytes.
//! None of these belongs to a session: `cid` of an answer is always 0.

use crate::{bytes_debug_fmt, plaintext_debug_fmt};
use custom_debug::Debug;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[cfg(feature = "typescript")]
use ts_rs::TS;

/// The conversation of the account `cid` with `peer_cid`.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq, Hash)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct KeptConversation {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub peer_cid: u64,
}

/// One stored record of a conversation, as it is stored.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct KeptRecord {
    /// What it is called within its conversation.
    pub name: String,
    #[debug(with = plaintext_debug_fmt)]
    #[cfg_attr(feature = "typescript", ts(type = "Uint8Array"))]
    #[serde(with = "crate::wire_bytes")]
    pub value: Vec<u8>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum KeptMessagesStep {
    /// Every conversation to move. Answered with `Conversations`; none means nothing is new.
    List,
    /// The records of `conversation` from the `from`th on, as many as one answer holds. Answered
    /// with `Records`.
    Read {
        conversation: KeptConversation,
        from: u32,
    },
    /// The next records of `conversation`, in order from 0; with the last of them, the digest of
    /// them all. Answered with `Taken`.
    Take {
        conversation: KeptConversation,
        from: u32,
        records: Vec<KeptRecord>,
        #[debug(skip)]
        #[cfg_attr(feature = "typescript", ts(type = "Uint8Array | null"))]
        #[serde(with = "crate::wire_bytes::option")]
        sha256: Option<Vec<u8>>,
    },
    /// Removes a conversation the other agent has taken whole, if the records here are still the
    /// ones `sha256` is of. Answered with `Removed`.
    Remove {
        conversation: KeptConversation,
        #[debug(with = bytes_debug_fmt)]
        #[cfg_attr(feature = "typescript", ts(type = "Uint8Array"))]
        #[serde(with = "crate::wire_bytes")]
        sha256: Vec<u8>,
    },
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum KeptMessagesTaken {
    /// The next records are wanted.
    More,
    /// Merged, stored and read back: the browser may remove the records this is the digest of.
    Merged {
        #[debug(with = bytes_debug_fmt)]
        #[cfg_attr(feature = "typescript", ts(type = "Uint8Array"))]
        #[serde(with = "crate::wire_bytes")]
        sha256: Vec<u8>,
    },
    /// Not taken: the account is not here. The conversation stays where it is.
    Unknown,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum KeptMessagesAnswer {
    Conversations(Vec<KeptConversation>),
    Records {
        records: Vec<KeptRecord>,
        /// The digest of every record of the conversation, beside the last of them.
        #[debug(skip)]
        #[cfg_attr(feature = "typescript", ts(type = "Uint8Array | null"))]
        #[serde(with = "crate::wire_bytes::option")]
        sha256: Option<Vec<u8>>,
    },
    Taken(KeptMessagesTaken),
    Removed,
    /// The step was not done: why, in words.
    Failed(String),
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct KeptMessages {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub request_id: Option<Uuid>,
    pub answer: KeptMessagesAnswer,
}

/// Where a conversation has messages the agent asked does not hold. Only an agent inside a page
/// says so: it cannot read the installed agent's store.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq, Default)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum EarlierMessages {
    /// Nowhere else.
    #[default]
    AllHere,
    /// With the Citadel Agent installed on this computer.
    WithInstalledAgent,
    /// Perhaps with it: an installed agent from before it left word had this account.
    MaybeWithInstalledAgent,
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::InternalServiceRequest;

    /// The agent's socket is JSON and its TCP connector bincode2; a step survives both.
    #[test]
    fn a_step_crosses_both_wires() {
        let step = KeptMessagesStep::Take {
            conversation: KeptConversation {
                cid: u64::MAX,
                peer_cid: 2,
            },
            from: 3,
            records: vec![KeptRecord {
                name: "metadata".into(),
                value: b"{}".to_vec(),
            }],
            sha256: Some(vec![7; 32]),
        };
        let request = InternalServiceRequest::KeptMessages {
            request_id: Uuid::new_v4(),
            step: step.clone(),
        };
        let json = serde_json::to_vec(&request).unwrap();
        let bytes = bincode2::serialize(&request).unwrap();
        let read: [InternalServiceRequest; 2] = [
            serde_json::from_slice(&json).unwrap(),
            bincode2::deserialize(&bytes).unwrap(),
        ];
        for request in read {
            let InternalServiceRequest::KeptMessages { step: read, .. } = request else {
                panic!("read back as another request");
            };
            assert_eq!(read, step);
        }
    }

    /// A conversation is the person's own words: what is logged of a step holds none of them.
    #[test]
    fn what_is_printed_of_a_record_is_not_what_it_says() {
        let record = KeptRecord {
            name: "0".into(),
            value: b"see you at noon".to_vec(),
        };
        let printed = format!("{record:?}");
        assert!(
            !printed.contains("see") && !printed.contains("115, 101"),
            "{printed}"
        );
    }
}
