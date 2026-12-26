//! The order a notice's sender name is looked for in, and what is kept.

use super::{named, remember_all, resolve, PeerNames};
use crate::kernel::notices::decide::NoticeSource;
use futures::future::BoxFuture;
use parking_lot::Mutex;

const ME: u64 = 7;
const BOB: u64 = 9;

#[derive(Default)]
struct Names {
    cached: Option<String>,
    registered: Option<String>,
    stored: Option<String>,
    asked: Mutex<Vec<&'static str>>,
    remembered: Mutex<Vec<(u64, u64, String)>>,
}

impl PeerNames for Names {
    fn cached(&self, _cid: u64, _peer: u64) -> Option<String> {
        self.asked.lock().push("cached");
        self.cached.clone()
    }
    fn registered(&self, _cid: u64, _peer: u64) -> BoxFuture<'_, Option<String>> {
        self.asked.lock().push("registered");
        Box::pin(async move { self.registered.clone() })
    }
    fn stored(&self, _cid: u64, _peer: u64) -> BoxFuture<'_, Option<String>> {
        self.asked.lock().push("stored");
        Box::pin(async move { self.stored.clone() })
    }
    fn remember(&self, cid: u64, peer: u64, name: &str) {
        self.remembered.lock().push((cid, peer, name.to_string()));
    }
}

fn some(name: &str) -> Option<String> {
    Some(name.to_string())
}

#[tokio::test]
async fn a_name_heard_this_run_is_used_and_nothing_else_is_asked() {
    let names = Names {
        cached: some("bob"),
        registered: some("robert"),
        ..Names::default()
    };
    assert_eq!(resolve(&names, ME, BOB).await, some("bob"));
    assert_eq!(*names.asked.lock(), vec!["cached"]);
    assert!(names.remembered.lock().is_empty());
}

#[tokio::test]
async fn after_a_restart_the_accounts_registered_peer_names_the_sender_and_is_kept() {
    // The live failure: an empty cache (agent restarted, or the account signed out and in).
    let names = Names {
        registered: some("bob"),
        stored: some("old-bob"),
        ..Names::default()
    };
    assert_eq!(resolve(&names, ME, BOB).await, some("bob"));
    assert_eq!(*names.asked.lock(), vec!["cached", "registered"]);
    assert_eq!(*names.remembered.lock(), vec![(ME, BOB, "bob".to_string())]);
}

#[tokio::test]
async fn the_stored_conversation_names_a_peer_the_account_has_no_record_of() {
    let names = Names {
        stored: some("bob"),
        ..Names::default()
    };
    assert_eq!(resolve(&names, ME, BOB).await, some("bob"));
    assert_eq!(*names.asked.lock(), vec!["cached", "registered", "stored"]);
    assert_eq!(*names.remembered.lock(), vec![(ME, BOB, "bob".to_string())]);
}

#[tokio::test]
async fn a_blank_name_is_no_name() {
    let names = Names {
        cached: some(""),
        registered: some("  "),
        stored: some("bob"),
        ..Names::default()
    };
    assert_eq!(resolve(&names, ME, BOB).await, some("bob"));
}

#[tokio::test]
async fn nobody_knowing_the_name_answers_none_and_keeps_nothing() {
    let names = Names::default();
    assert_eq!(resolve(&names, ME, BOB).await, None);
    assert!(names.remembered.lock().is_empty());
}

fn unnamed_sources() -> Vec<NoticeSource> {
    vec![
        NoticeSource::Message {
            peer: BOB,
            peer_username: None,
            text: "hi".into(),
        },
        NoticeSource::IncomingCall {
            peer: BOB,
            peer_username: None,
        },
        NoticeSource::FileOffer {
            peer: BOB,
            peer_username: None,
            file_name: "plans.pdf".into(),
        },
        NoticeSource::GroupInvite {
            peer: BOB,
            peer_username: None,
        },
        NoticeSource::PeerRequest {
            peer: BOB,
            peer_username: None,
        },
    ]
}

#[tokio::test]
async fn every_kind_of_notice_is_named_when_its_event_did_not_say_who() {
    // The message was the one left out: only invitations and file offers were looked up, so a
    // message's notice after a restart said "Someone" over a body that showed the text.
    for source in unnamed_sources() {
        let names = Names {
            registered: some("bob"),
            ..Names::default()
        };
        let filled = named(&names, ME, source.clone()).await;
        assert_eq!(filled.peer_username(), Some("bob"), "{source:?}");
    }
}

#[tokio::test]
async fn a_name_the_event_carried_is_kept_and_nothing_is_asked() {
    let names = Names {
        registered: some("robert"),
        ..Names::default()
    };
    let carried = NoticeSource::Message {
        peer: BOB,
        peer_username: Some("bob".into()),
        text: "hi".into(),
    };
    assert_eq!(named(&names, ME, carried.clone()).await, carried);
    assert!(names.asked.lock().is_empty());
}

#[tokio::test]
async fn a_peer_nobody_can_name_stays_unnamed() {
    let source = unnamed_sources().remove(0);
    let filled = named(&Names::default(), ME, source).await;
    assert_eq!(filled.peer_username(), None);
}

#[tokio::test]
async fn every_peer_the_network_view_draws_is_named_from_the_accounts_records() {
    // The live failure: after a restart the view labelled the peer "Peer <cid>".
    let names = Names {
        registered: some("bob"),
        ..Names::default()
    };
    remember_all(&names, ME, &[BOB, 11]).await;
    let remembered = names.remembered.lock().clone();
    assert_eq!(
        remembered,
        vec![(ME, BOB, "bob".to_string()), (ME, 11, "bob".to_string())]
    );
}

#[tokio::test]
async fn a_peer_already_named_this_run_is_not_asked_about_again() {
    let names = Names {
        cached: some("bob"),
        ..Names::default()
    };
    remember_all(&names, ME, &[BOB]).await;
    assert_eq!(*names.asked.lock(), vec!["cached"]);
}
