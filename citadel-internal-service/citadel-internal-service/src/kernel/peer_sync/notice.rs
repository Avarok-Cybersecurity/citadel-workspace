//! What the page is told when the sync removes contacts: each one, as the local list knew it,
//! and who removed it and when where the server kept that (pure).

use citadel_internal_service_types::{ContactsRemovedNotification, RemovedContact};
use citadel_sdk::prelude::MutualPeer;
use citadel_sdk::types::proto::EndedPair;

/// The notice for `removed` (CIDs) of session `cid`, named from `before` (the local list before
/// the sync), with the reason from `ended` where the server kept one for that peer.
pub(crate) fn removal_notice(
    cid: u64,
    before: &[MutualPeer],
    removed: &[u64],
    ended: Option<&[EndedPair]>,
) -> ContactsRemovedNotification {
    let removed = removed
        .iter()
        .map(|&peer_cid| {
            let peer_username = before
                .iter()
                .find(|peer| peer.cid == peer_cid)
                .and_then(|peer| peer.username.clone());
            let record = ended.and_then(|ended| ended.iter().find(|e| e.peer_cid == peer_cid));
            RemovedContact {
                peer_cid,
                peer_username,
                ended_by: record.map(|record| record.ended_by.into()),
                at_ms: record.map(|record| record.at_ms),
            }
        })
        .collect();
    ContactsRemovedNotification {
        cid,
        removed,
        request_id: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use citadel_internal_service_types::ContactRemovedBy;
    use citadel_sdk::types::proto::EndedBy;

    fn peer(cid: u64) -> MutualPeer {
        MutualPeer {
            parent_icid: 0,
            cid,
            username: Some(format!("user{cid}")),
        }
    }

    #[test]
    fn a_contact_the_server_kept_a_record_of_says_who_removed_it() {
        let ended = [EndedPair {
            peer_cid: 2,
            ended_by: EndedBy::Peer,
            at_ms: 9,
        }];
        let notice = removal_notice(1, &[peer(2)], &[2], Some(&ended));
        let only = &notice.removed[0];
        assert_eq!(only.peer_username.as_deref(), Some("user2"));
        assert_eq!(
            (only.ended_by, only.at_ms),
            (Some(ContactRemovedBy::Peer), Some(9))
        );
    }

    #[test]
    fn a_contact_with_no_record_is_unknown() {
        let other = [EndedPair {
            peer_cid: 3,
            ended_by: EndedBy::ThisAccount,
            at_ms: 9,
        }];
        for ended in [None, Some(&other[..])] {
            let notice = removal_notice(1, &[peer(2)], &[2], ended);
            assert_eq!(
                (notice.removed[0].ended_by, notice.removed[0].at_ms),
                (None, None)
            );
        }
    }
}
