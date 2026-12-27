//! The shell keeps the network watch open: one that ends or will not open is opened again on
//! the restart schedule, a reopen counts as a change, and a restart loop is alerted once.
//! The rig's schedule: waits of 1 s doubling to 4 s; a loop is more than 3 within 60 s.

use super::shell::{Signal, LOG};
use super::shell_rig::*;
use super::types::SupervisorEvent;
use citadel_internal_service_types::P2pPathReport;
use citadel_sdk::logging::tracing::{self, field, Event, Level, Subscriber};
use parking_lot::Mutex;
use std::sync::Arc;
use std::time::Duration;
use tracing_subscriber::layer::{Context, Layer, SubscriberExt};

/// The `error!` lines the supervisor logs, by message.
#[derive(Clone, Default)]
struct Alerts(Arc<Mutex<Vec<String>>>);

struct Message(String);

impl field::Visit for Message {
    fn record_debug(&mut self, field: &field::Field, value: &dyn std::fmt::Debug) {
        if field.name() == "message" {
            self.0 = format!("{value:?}");
        }
    }
}

impl<S: Subscriber> Layer<S> for Alerts {
    fn on_event(&self, event: &Event<'_>, _ctx: Context<'_, S>) {
        let meta = event.metadata();
        if *meta.level() == Level::ERROR && meta.target() == LOG {
            let mut message = Message(String::new());
            event.record(&mut message);
            self.0.lock().push(message.0);
        }
    }
}

impl Alerts {
    fn count(&self) -> usize {
        self.0.lock().len()
    }
}

fn retry(attempt: u32, wait_millis: u64) -> Call {
    Call::Report(SupervisorEvent::WatchRetry {
        attempt,
        next_in: Duration::from_millis(wait_millis),
    })
}

/// Ends the open watch and waits out the restart: the windows are told the reopen is due, and
/// the reopen is a change.
async fn die_and_reopen(rig: &mut Rig, wait_millis: u64) {
    rig.end_watch();
    assert_eq!(rig.next().await, Call::WatchEnded);
    assert_eq!(
        rig.next().await,
        retry(1, wait_millis),
        "the reopen is announced"
    );
    rig.advance(wait_millis);
    assert_eq!(
        rig.next().await,
        Call::Rebind,
        "reopened {wait_millis} ms on"
    );
    assert_eq!(rig.next().await, Call::Probe);
    assert_eq!(rig.next().await, Call::Wake, "a network may have come");
    assert_eq!(
        rig.next().await,
        Call::Report(SupervisorEvent::WatchRestored { attempt: 1 })
    );
}

#[tokio::test]
async fn a_watch_that_ends_is_reopened_and_the_reopen_re_arms_relayed_peers() {
    let mut rig = rig(POLICY);
    rig.signals
        .send(Signal::PeerUp(PEER, P2pPathReport::ServerRelay, None))
        .unwrap();
    rig.sync().await;
    die_and_reopen(&mut rig, 1000).await;
    assert_eq!(rig.next().await, Call::Upgrade(PEER, true));
    rig.marker().await;
}

#[tokio::test]
async fn a_watch_that_keeps_dying_is_alerted_once_per_episode() {
    let alerts = Alerts::default();
    let _guard =
        tracing::subscriber::set_default(tracing_subscriber::registry().with(alerts.clone()));
    let mut rig = rig(POLICY);
    for wait in [1000, 2000, 4000] {
        die_and_reopen(&mut rig, wait).await;
    }
    assert_eq!(
        alerts.count(),
        0,
        "three restarts in a minute is not yet a loop"
    );
    for _ in 0..4 {
        die_and_reopen(&mut rig, 4000).await;
    }
    assert_eq!(
        *alerts.0.lock(),
        vec!["the network watch restarted 4 times within 60 s; address changes may be going unnoticed".to_string()],
        "the fourth restart within the minute, and only that one"
    );
    rig.advance(61_000);
    for wait in [1000, 2000, 4000, 4000] {
        die_and_reopen(&mut rig, wait).await;
    }
    assert_eq!(
        alerts.count(),
        2,
        "a watch that held for a minute ended the episode"
    );
}

#[tokio::test]
async fn a_watch_that_will_not_open_is_tried_again() {
    let mut rig = rig(POLICY);
    *rig.watches.failures.lock() = 2;
    assert_eq!(rig.next().await, Call::OpenFailed);
    assert_eq!(rig.next().await, retry(1, 1000));
    rig.advance(1000);
    assert_eq!(rig.next().await, Call::OpenFailed);
    assert_eq!(
        rig.next().await,
        retry(2, 2000),
        "numbered, with the longer wait"
    );
    rig.advance(2000);
    assert_eq!(
        rig.next().await,
        Call::Rebind,
        "opened at last: a change may have been missed"
    );
    assert_eq!(rig.next().await, Call::Probe);
    assert_eq!(rig.next().await, Call::Wake, "a network may have come");
    assert_eq!(
        rig.next().await,
        Call::Report(SupervisorEvent::WatchRestored { attempt: 2 }),
        "the windows are told it is open again"
    );
    rig.marker().await;
}
