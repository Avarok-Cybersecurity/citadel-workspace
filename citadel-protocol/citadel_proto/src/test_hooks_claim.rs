//! A client that names another account in the object requests it sends, over its own real
//! connection (`a_stored_object_belongs_to_its_sender`). No node does this; whoever receives such
//! a request goes by the session it came from. A client that claims another account also takes
//! whatever answers its pull. A session that claims nothing sends and takes what it always does.

use super::lock;
use citadel_types::proto::{VirtualConnectionType, VirtualObjectMetadata};
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

/// Where a session's requests name `account` instead of its own.
#[derive(Clone, Copy, Debug)]
pub enum Claim {
    /// The metadata of an object it stores, and the header of a pull or a delete.
    Object { account: u64 },
    /// As `Object`, and also the connection a stored object's header names.
    Connection { account: u64 },
    /// As `Object`, and a pull's or a delete's header names the session itself as its target.
    ToItself { account: u64 },
}

impl Claim {
    fn account(self) -> u64 {
        match self {
            Self::Object { account }
            | Self::Connection { account }
            | Self::ToItself { account } => account,
        }
    }
}

static CLAIMS: OnceLock<Mutex<HashMap<u64, Claim>>> = OnceLock::new();

/// What every object request of `session_cid` claims from now on; `None` ends it.
pub fn set(session_cid: u64, claim: Option<Claim>) {
    let mut claims = lock(&CLAIMS, HashMap::new);
    let _ = match claim {
        Some(claim) => claims.insert(session_cid, claim),
        None => claims.remove(&session_cid),
    };
}

fn of(session_cid: u64) -> Option<Claim> {
    lock(&CLAIMS, HashMap::new).get(&session_cid).copied()
}

/// The (sender, target) a pull's or a delete's header names.
pub(crate) fn header_cids(session_cid: u64, target_cid: u64) -> (u64, u64) {
    match of(session_cid) {
        Some(Claim::ToItself { account }) => (account, session_cid),
        Some(claim) => (claim.account(), target_cid),
        None => (session_cid, target_cid),
    }
}

/// What the payload of a file header names.
pub(crate) fn stored_as(
    session_cid: u64,
    connection: VirtualConnectionType,
    mut metadata: VirtualObjectMetadata,
) -> (VirtualConnectionType, VirtualObjectMetadata) {
    let Some(claim) = of(session_cid) else {
        return (connection, metadata);
    };
    let account = claim.account();
    metadata.cid = account;
    metadata.author = account.to_string();
    let connection = match (claim, connection) {
        (Claim::Connection { .. }, VirtualConnectionType::LocalGroupServer { .. }) => {
            VirtualConnectionType::LocalGroupServer {
                session_cid: account,
            }
        }
        (Claim::Connection { .. }, VirtualConnectionType::LocalGroupPeer { peer_cid, .. }) => {
            VirtualConnectionType::LocalGroupPeer {
                session_cid: account,
                peer_cid,
            }
        }
        (_, honest) => honest,
    };
    (connection, metadata)
}

/// An answer to a pull of `session_cid`, as it takes it: a claiming session does not mind whom the
/// answer names, and reads it as `sender`'s.
pub(crate) fn taken(
    session_cid: Option<u64>,
    sender: (VirtualConnectionType, u64),
    answer: (VirtualConnectionType, VirtualObjectMetadata),
) -> (VirtualConnectionType, VirtualObjectMetadata) {
    if session_cid.and_then(of).is_none() {
        return answer;
    }
    let ((connection, cid), (_, mut metadata)) = (sender, answer);
    metadata.cid = cid;
    (connection, metadata)
}

#[cfg(test)]
mod tests {
    use super::*;
    use citadel_types::proto::TransferType;

    #[test]
    fn a_session_that_claims_nothing_sends_what_it_always_sends() {
        const SESSION: u64 = 0xc1a1;
        const PEER: u64 = 0xc1a2;
        let connection = VirtualConnectionType::LocalGroupPeer {
            session_cid: SESSION,
            peer_cid: PEER,
        };
        let metadata = VirtualObjectMetadata {
            name: "a.txt".into(),
            date_created: "today".into(),
            author: SESSION.to_string(),
            plaintext_length: 3,
            group_count: 1,
            object_id: 5u128.into(),
            cid: SESSION,
            transfer_type: TransferType::FileTransfer,
        };
        let honest = format!("{connection:?} {metadata:?}");
        let sent = |()| {
            let (connection, metadata) = stored_as(SESSION, connection, metadata.clone());
            format!("{connection:?} {metadata:?}")
        };
        assert_eq!(sent(()), honest);
        assert_eq!(header_cids(SESSION, PEER), (SESSION, PEER));

        let other = VirtualConnectionType::LocalGroupServer { session_cid: 9 };
        let takes = || {
            let answer = (connection, metadata.clone());
            let (connection, metadata) = taken(Some(SESSION), (other, 9), answer);
            format!("{connection:?} {metadata:?}")
        };
        assert_eq!(takes(), honest);

        set(SESSION, Some(Claim::ToItself { account: 9 }));
        assert_ne!(takes(), honest);
        assert_ne!(sent(()), honest);
        assert_eq!(header_cids(SESSION, PEER), (9, SESSION));
        set(SESSION, None);
        assert_eq!(sent(()), honest);
        assert_eq!(header_cids(SESSION, PEER), (SESSION, PEER));
    }
}
