//! The in-page agent's network watch (adapters/hints.rs) in the real shell. A worker has no
//! route socket; before the page forwarded hints, its watch never opened, and the windows were
//! told every few seconds that it was retrying ("Network changes may be noticed late"). A hint
//! watch opens at once, so that report never comes, and each hint is a change: the shell rebinds
//! and probes the server link, which is how going offline and back is noticed.

use super::adapters::NetworkHints;
use super::shell_rig::*;
use super::types::NetworkChange;
use std::sync::Arc;

#[tokio::test]
async fn a_hinted_watch_never_retries_and_offline_then_online_is_noticed() {
    let hints = NetworkHints::default();
    let mut rig = rig_watching(POLICY, Some(Arc::new(hints.clone())));
    // Every call the shell made at start-up comes before the sync's own: a watch retry there
    // fails the sync's first assertion.
    rig.sync().await;
    for (reason, change) in [
        ("offline", NetworkChange::Lost),
        ("online", NetworkChange::MaybeBack),
    ] {
        hints.notify(change);
        assert_eq!(rig.next().await, Call::Rebind, "{reason} is a change");
        assert_eq!(rig.next().await, Call::Probe, "{reason} probes the link");
    }
    assert_eq!(rig.next().await, Call::Wake, "only online wakes a heal");
}
