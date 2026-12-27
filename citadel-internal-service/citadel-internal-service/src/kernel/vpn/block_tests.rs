//! What a page with no signed-in account is told of the block.

use super::*;
use citadel_internal_service_types::vpn::VpnState;
use VpnBlockFailureReason::HelperNotAnswering;

fn status(blocking: Option<bool>, block_ends_utc_ms: Option<u64>) -> TunnelStatus {
    TunnelStatus {
        state: VpnState::Blocked,
        server: None,
        resolvers: vec![],
        live: None,
        block_ends_utc_ms,
        blocking,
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
fn the_helpers_clock_is_the_blocks_end() {
    let held = HelperStatus::Ready {
        hold_left_secs: Some(90),
        ended: None,
    };
    let block = Block {
        blocked: true,
        ends_utc_ms: Some(91_000),
    };
    assert_eq!(of_helper(&held, 1_000), Ok(block));
    let free = HelperStatus::Ready {
        hold_left_secs: None,
        ended: None,
    };
    assert_eq!(of_helper(&free, 1_000), Ok(OPEN));
}

/// Control: read any of these as "nothing is blocked", and a page says so of a computer whose
/// internet is blocked.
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
        assert_eq!(of_helper(&silent, 0), Err(HelperNotAnswering), "{silent:?}");
    }
    assert_eq!(of_tunnel(&status(None, None)), Err(HelperNotAnswering));
}

#[test]
fn a_tunnels_block_ends_when_it_says_and_an_open_machine_has_no_end() {
    let of = |blocking| of_tunnel(&status(Some(blocking), Some(5)));
    let block = Block {
        blocked: true,
        ends_utc_ms: Some(5),
    };
    assert_eq!(of(true), Ok(block));
    assert_eq!(of(false), Ok(OPEN));
}

#[tokio::test]
async fn what_was_said_of_a_block_is_forgotten_as_it_begins_and_as_it_ends() {
    let notes = BlockNotes::default();
    let (tell, status_of) = watch::channel(status(Some(false), None));
    let following = tokio::spawn(follow(notes.clone(), status_of));
    for (blocking, kept) in [(true, None), (true, Some(true)), (false, None)] {
        notes.dialled(true);
        tell.send(status(Some(blocking), None)).unwrap();
        tokio::time::sleep(Duration::from_millis(20)).await;
        assert_eq!(notes.workspace_answered(), kept, "{blocking}");
    }
    drop(tell);
    following.await.unwrap();
}
