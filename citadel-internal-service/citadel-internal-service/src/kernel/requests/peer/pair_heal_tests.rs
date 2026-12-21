use super::*;
use citadel_sdk::prelude::MutualPeer;

const PEER: u64 = 20;
const OTHER: u64 = 30;

fn synced(cids: &[u64]) -> Result<Reconciled, String> {
    Ok(Reconciled {
        list: cids
            .iter()
            .map(|&cid| MutualPeer {
                parent_icid: 0,
                cid,
                username: Some(format!("user{cid}")),
            })
            .collect(),
        restored: vec![],
        removed: vec![],
    })
}

#[test]
fn a_pair_the_local_list_holds_is_dialled_without_asking() {
    assert_eq!(plan(true, PEER, None), PairPlan::Dial);
}

#[test]
fn a_pair_the_sync_brought_back_is_dialled() {
    assert_eq!(
        plan(false, PEER, Some(&synced(&[OTHER, PEER]))),
        PairPlan::Dial
    );
}

#[test]
fn a_pair_the_server_does_not_list_is_a_missing_registration() {
    assert_eq!(
        plan(false, PEER, Some(&synced(&[OTHER]))),
        PairPlan::Missing
    );
    assert_eq!(plan(false, PEER, Some(&synced(&[]))), PairPlan::Missing);
}

#[test]
fn a_server_that_cannot_be_asked_is_not_read_as_no_pair() {
    let failed = Err("the server could not be asked: link down".to_string());
    assert_eq!(plan(false, PEER, Some(&failed)), PairPlan::Dial);
}
