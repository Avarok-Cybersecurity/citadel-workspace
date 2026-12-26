use super::*;

fn held(owner: Uuid, owner_connected: bool, can_deliver: bool) -> Option<Held> {
    Some(Held {
        owner,
        owner_connected,
        can_deliver,
    })
}

#[test]
fn a_second_window_does_not_take_a_live_call() {
    // The field's shape: the installed app and a browser tab attached to one session. The tab
    // opens media for a call the app is carrying. It used to get the session, and the app's
    // call went silent in both directions with nothing said to either.
    let (app, tab) = (Uuid::new_v4(), Uuid::new_v4());
    assert_eq!(on_open(held(app, true, true), tab, false), OnOpen::Refuse);
    // Not working is not abandoned: the owner is still there and reopens its own session.
    assert_eq!(on_open(held(app, true, false), tab, false), OnOpen::Refuse);
}

#[test]
fn a_window_that_says_so_takes_the_call_and_the_owner_is_named() {
    let (app, tab) = (Uuid::new_v4(), Uuid::new_v4());
    assert_eq!(
        on_open(held(app, true, true), tab, true),
        OnOpen::Move { from: app }
    );
}

#[test]
fn an_owner_that_is_gone_is_replaced_without_being_asked() {
    // A reload or an agent-socket reconnect: the old connection's uuid owns the session and
    // nothing is behind it. The reconnect path as it always was.
    let (gone, back) = (Uuid::new_v4(), Uuid::new_v4());
    assert_eq!(
        on_open(held(gone, false, true), back, false),
        OnOpen::Rebuild
    );
    assert_eq!(
        on_open(held(gone, false, false), back, true),
        OnOpen::Rebuild
    );
}

#[test]
fn the_owners_own_open_confirms_a_working_session_and_rebuilds_a_broken_one() {
    let owner = Uuid::new_v4();
    assert_eq!(
        on_open(held(owner, true, true), owner, false),
        OnOpen::Confirm
    );
    assert_eq!(
        on_open(held(owner, true, false), owner, false),
        OnOpen::Rebuild
    );
    // Taking over one's own session is the same open.
    assert_eq!(
        on_open(held(owner, true, true), owner, true),
        OnOpen::Confirm
    );
}

#[test]
fn no_session_is_installed_for_whoever_asks() {
    assert_eq!(on_open(None, Uuid::new_v4(), false), OnOpen::Install);
}

/// A connection whose uuid was replaced must not be able to push frames into the call its
/// replacement opened -- that is audio and video injected into somebody's live call.
#[test]
fn a_stale_connection_cannot_send_into_the_call_that_replaced_it() {
    let (dead, live) = (Uuid::new_v4(), Uuid::new_v4());
    assert!(!send_authorised(Some(live), dead));
    assert!(send_authorised(Some(live), live));
}

/// A second tab that never opened a call has no session to send into.
#[test]
fn sending_needs_a_session_at_all() {
    assert!(!send_authorised(None, Uuid::new_v4()));
}

/// The client's uuid is replaced, the new connection opens a call, and a `MediaClose` from the
/// dead connection finally arrives. It must not end a call it does not own.
#[test]
fn a_stale_connection_cannot_close_the_new_owners_session() {
    let (old_owner, new_owner) = (Uuid::new_v4(), Uuid::new_v4());
    assert!(!close_authorised(Some(new_owner), None, old_owner));
    assert!(close_authorised(Some(new_owner), None, new_owner));
}

/// Same race, one step earlier: the new owner's open is still awaiting its UDP channel, so
/// only the pending claim stands between a stale close and a cancelled call.
#[test]
fn a_stale_connection_cannot_cancel_the_new_owners_pending_open() {
    let (old_owner, new_owner) = (Uuid::new_v4(), Uuid::new_v4());
    assert!(!close_authorised(None, Some(new_owner), old_owner));
    assert!(close_authorised(None, Some(new_owner), new_owner));
}

/// A live session outranks a leftover claim.
#[test]
fn the_established_session_owner_wins_over_a_leftover_claim() {
    let (owner, stale_claim) = (Uuid::new_v4(), Uuid::new_v4());
    assert!(!close_authorised(
        Some(owner),
        Some(stale_claim),
        stale_claim
    ));
    assert!(close_authorised(Some(owner), Some(stale_claim), owner));
}

/// An idempotent hang-up from any connection still succeeds.
#[test]
fn closing_nothing_is_allowed() {
    assert!(close_authorised(None, None, Uuid::new_v4()));
}
