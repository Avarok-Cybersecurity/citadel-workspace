//! Which window a media session belongs to, decided in one place.
//!
//! A session's frames are accepted from, and delivered to, exactly one localhost connection: a
//! window. A session is attached to several windows at once (kernel/session_subscribers.rs), so
//! "the window that owns the call" is a question every media request has to ask, and three
//! handlers each asked it their own way. The open's way was to hand the session to whichever
//! window asked last: a second window of the same session took a live call from the first
//! without either being told, the first went on sending frames that were refused, and the
//! frames it should have received went to the other.
//!
//! The owner now changes only when the owner's connection is gone (a reload, a reconnect) or
//! the asking window says it is taking the call over. Anything else is refused by name
//! (`MediaRefusal::OwnedByAnotherWindow`). docs/plans/connection-identity-2-invariants.md, A3.
//!
//! This file is the one place a session's owner is compared
//! (scripts/check-media-selects-by-id.mjs).

use uuid::Uuid;

/// What a refused window is told. With `MediaRefusal::OwnedByAnotherWindow`.
pub(crate) const OWNED_BY_ANOTHER_WINDOW: &str =
    "this call's media is open in another window of this session; end it there, or take the \
     call over from this one";

/// The session a peer has when a request about it arrives.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Held {
    pub owner: Uuid,
    /// The owner's localhost connection is still there.
    pub owner_connected: bool,
    /// Both directions run, on the connection the peer is reached by.
    pub can_deliver: bool,
}

/// What an open does about the session it found.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum OnOpen {
    /// No session: one is installed for the requester.
    Install,
    /// The requester's own, working: confirmed as it is.
    Confirm,
    /// The requester's own and not working, or an owner that is gone: rebuilt for the requester.
    Rebuild,
    /// Another window's, taken over: that window is told, and the session rebuilt.
    Move { from: Uuid },
    /// Another window's, and it is still there.
    Refuse,
}

pub(crate) fn on_open(held: Option<Held>, requester: Uuid, take_over: bool) -> OnOpen {
    match held {
        None => OnOpen::Install,
        Some(held) if held.owner == requester => {
            if held.can_deliver {
                OnOpen::Confirm
            } else {
                OnOpen::Rebuild
            }
        }
        Some(held) if !held.owner_connected => OnOpen::Rebuild,
        Some(held) if take_over => OnOpen::Move { from: held.owner },
        Some(_) => OnOpen::Refuse,
    }
}

/// Whether `requester` may push frames into an established media session.
///
/// What it prevents is a connection that does not hold the call -- one whose uuid was replaced
/// by a reconnect, or another window of the session -- injecting audio and video frames into a
/// live call on the same peer pair.
pub(crate) fn send_authorised(session_owner: Option<Uuid>, requester: Uuid) -> bool {
    session_owner == Some(requester)
}

/// Whether `requester` may tear down whatever media state a peer currently has.
///
/// An established session names its owner outright. With no session yet, the only thing a
/// close can affect is an open still awaiting its channel, so that open's owner decides. With
/// neither, there is nothing to cancel and the generation bump is a no-op, so it costs nothing
/// to allow.
pub(crate) fn close_authorised(
    session_owner: Option<Uuid>,
    pending_owner: Option<Uuid>,
    requester: Uuid,
) -> bool {
    match (session_owner, pending_owner) {
        (Some(owner), _) => owner == requester,
        (None, Some(pending)) => pending == requester,
        (None, None) => true,
    }
}

#[cfg(test)]
#[path = "ownership_tests.rs"]
mod tests;
