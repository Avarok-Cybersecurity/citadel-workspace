use super::*;

fn peers(cids: &[u64]) -> Vec<MutualPeer> {
    cids.iter()
        .map(|&cid| MutualPeer {
            parent_icid: 0,
            cid,
            username: Some(format!("user{cid}")),
        })
        .collect()
}

fn cids(list: &[MutualPeer]) -> Vec<u64> {
    list.iter().map(|peer| peer.cid).collect()
}

#[test]
fn a_peer_the_copy_lost_is_restored_from_the_server() {
    let local = peers(&[1]);
    let synced = reconcile(&local, &peers(&[1, 2]), &local);
    assert_eq!(cids(&synced.list), vec![1, 2]);
    assert_eq!((synced.restored, synced.removed), (vec![2], vec![]));
}

#[test]
fn a_peer_the_server_no_longer_lists_is_removed() {
    let local = peers(&[1, 2]);
    let synced = reconcile(&local, &peers(&[1]), &local);
    assert_eq!(cids(&synced.list), vec![1]);
    assert_eq!((synced.restored, synced.removed), (vec![], vec![2]));
}

#[test]
fn a_registration_completed_while_the_server_was_asked_stands() {
    let synced = reconcile(&peers(&[1]), &peers(&[1]), &peers(&[1, 3]));
    assert_eq!(cids(&synced.list), vec![1, 3]);
    assert!(!synced.changed());
}

#[test]
fn a_removal_made_while_the_server_was_asked_stands() {
    let synced = reconcile(&peers(&[1, 2]), &peers(&[1, 2]), &peers(&[1]));
    assert_eq!(cids(&synced.list), vec![1]);
    assert!(!synced.changed());
}

#[test]
fn a_list_that_agrees_changes_nothing() {
    let local = peers(&[1, 2]);
    assert!(!reconcile(&local, &local, &local).changed());
}
