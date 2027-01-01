//! What a page with no signed-in account is told of the block.

use super::*;
use citadel_internal_service_types::vpn::VpnState;
use VpnBlockFailureReason::HelperNotAnswering;

fn status(blocking: Option<bool>) -> TunnelStatus {
    TunnelStatus {
        state: VpnState::Blocked,
        server: None,
        resolvers: vec![],
        live: None,
        blocking,
        kept: None,
    }
}

#[test]
fn a_workspace_that_answered_is_not_hidden_by_one_that_did_not() {
    let notes = BlockNotes::default();
    assert_eq!(notes.workspace_answered(), None);
    notes.dialled(false);
    assert_eq!(notes.workspace_answered(), Some(false));
    notes.dialled(true);
    notes.dialled(false);
    assert_eq!(notes.workspace_answered(), Some(true));
    notes.forget();
    assert_eq!(notes.workspace_answered(), None);
}

#[test]
fn the_helpers_greeting_says_whether_it_blocks() {
    for blocking in [true, false] {
        let ready = HelperStatus::Ready {
            blocking,
            ended: None,
        };
        assert_eq!(of_helper(&ready), Ok(blocking));
    }
}

#[test]
fn a_helper_that_does_not_say_leaves_the_block_unknown() {
    let outdated = HelperStatus::NeedsUpdate {
        helper: 1,
        agent: 2,
    };
    let stuck = HelperStatus::RecoveryFailed {
        at: citadel_vpn_helper_client::Stuck::Rules,
    };
    for silent in [HelperStatus::Missing, HelperStatus::Busy, outdated, stuck] {
        assert_eq!(of_helper(&silent), Err(HelperNotAnswering), "{silent:?}");
    }
    assert_eq!(of_tunnel(&status(None)), Err(HelperNotAnswering));
}

#[test]
fn a_tunnel_says_whether_it_blocks() {
    for blocking in [true, false] {
        assert_eq!(of_tunnel(&status(Some(blocking))), Ok(blocking));
    }
}

#[tokio::test]
async fn what_was_said_of_a_block_is_forgotten_as_it_begins_and_as_it_ends() {
    let notes = BlockNotes::default();
    let (tell, status_of) = watch::channel(status(Some(false)));
    let following = tokio::spawn(follow(notes.clone(), status_of));
    for (blocking, kept) in [(true, None), (true, Some(true)), (false, None)] {
        notes.dialled(true);
        tell.send(status(Some(blocking))).unwrap();
        tokio::time::sleep(Duration::from_millis(20)).await;
        assert_eq!(notes.workspace_answered(), kept, "{blocking}");
    }
    drop(tell);
    following.await.unwrap();
}
