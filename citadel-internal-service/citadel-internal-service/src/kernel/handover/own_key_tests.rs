//! A second browser that signed in to the same account by itself: its version has a signing key of
//! its own, so it shows nothing. Whatever the installed agent's lease, both versions stay.

use super::several_accounts::{queued, queues};
use super::*;
use citadel_sdk::logging::tracing;
use parking_lot::Mutex;
use tracing_subscriber::layer::{Context, Layer, SubscriberExt};

const TAKE: LeaseIntent = LeaseIntent::TakeLease { ttl_ms: TTL };

/// The warnings of this test's thread.
#[derive(Clone, Default)]
struct Warnings(Arc<Mutex<Vec<String>>>);

struct Message(String);

impl tracing::field::Visit for Message {
    fn record_debug(&mut self, field: &tracing::field::Field, value: &dyn std::fmt::Debug) {
        if field.name() == "message" {
            self.0 = format!("{value:?}");
        }
    }
}

impl<S: tracing::Subscriber> Layer<S> for Warnings {
    fn on_event(&self, event: &tracing::Event<'_>, _ctx: Context<'_, S>) {
        if *event.metadata().level() == tracing::Level::WARN {
            let mut message = Message(String::new());
            event.record(&mut message);
            self.0.lock().push(message.0);
        }
    }
}

impl Warnings {
    fn naming(&self, what: &str) -> usize {
        let account = format!("account {ALICE}");
        let said = self.0.lock();
        let said = said.iter().filter(|one| one.contains(&account));
        said.filter(|one| one.contains(what)).count()
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Lease {
    Never,
    Live,
    RanOut,
}

/// Both signed in to `ALICE` by themselves, with the same recovery root, and both have a message
/// to send.
async fn apart(lease: Lease) -> (Agent, Agent) {
    let (installed, second) = (agent(InstalledAgent).await, agent(InPageAgent).await);
    installed.has(ALICE, &[1]).await;
    second.has(ALICE, &[1]).await;
    queues(&installed, 1, b"from the agent").await;
    queues(&second, 1, b"from the browser").await;
    if lease != Lease::Never {
        installed.takes_the_lease(1).await;
    }
    if lease == Lease::Live {
        let _renewed = installed.lend(LAPSED).await.unwrap();
    }
    (installed, second)
}

async fn as_they_were(installed: &Agent, second: &Agent, keys: &[Vec<u8>; 2], when: &str) {
    assert_eq!(installed.signing_key(ALICE).await, keys[0], "{when}");
    assert_eq!(second.signing_key(ALICE).await, keys[1], "{when}");
    assert_eq!(
        queued(installed).await,
        [b"from the agent".to_vec()],
        "{when}"
    );
    assert_eq!(
        queued(second).await,
        [b"from the browser".to_vec()],
        "{when}"
    );
    assert_eq!(second.said(ALICE).await.as_deref(), Some(&b"hi"[..]));
}

#[tokio::test]
async fn neither_side_loses_anything_and_the_account_is_named() {
    // With one dispatcher alive, a line first reached on another test's thread is off for good.
    let _second = tracing::Dispatch::new(tracing_subscriber::registry());
    for lease in [Lease::Never, Lease::Live, Lease::RanOut] {
        let log = Warnings::default();
        let _guard =
            tracing::subscriber::set_default(tracing_subscriber::registry().with(log.clone()));
        let (installed, second) = apart(lease).await;
        let keys = [
            installed.signing_key(ALICE).await,
            second.signing_key(ALICE).await,
        ];
        assert_ne!(keys[0], keys[1]);
        let given = second.went_on(ALICE).await;
        let taken = installed
            .side
            .take_in(given, TAKE, LAPSED + 2, &NOBODY)
            .await;
        match taken {
            Ok(taken) => {
                assert!(!taken.written.contains(&KEY), "{lease:?}");
                assert_eq!(log.naming("is not taken"), 1, "{lease:?}");
            }
            Err(refused) => {
                assert_eq!(lease, Lease::RanOut);
                let differs = Some(HandoverRefusalDetail::AccountDiffers);
                assert_eq!(refused.detail, differs);
                assert!(refused.refusal.1.contains(&format!("account {ALICE}")));
            }
        }
        as_they_were(&installed, &second, &keys, "after the hand-over").await;

        installed.takes_the_lease(LAPSED + 3).await;
        let mirror = |reach: Reach, now| {
            let (installed, second) = (&installed, &second);
            async move {
                let lent = installed.side.give(Some(TTL), now, &reach).await.unwrap();
                let not_proved = lent.not_proved.clone();
                let taken = second.follows(lent.records, now + 1).await.unwrap();
                (not_proved, taken.kept_own)
            }
        };
        let (not_proved, _) = mirror(NOBODY.clone(), LAPSED + 4).await;
        assert_eq!(not_proved, [ALICE], "{lease:?}");
        as_they_were(&installed, &second, &keys, "after a copy").await;

        if lease == Lease::RanOut {
            continue;
        }
        // It signs in at the installed agent, whose next copies name the account.
        let mut said = Vec::new();
        for now in [LAPSED + 6, LAPSED + 8] {
            let shown = Reach::Shown([ALICE].into());
            let (not_proved, kept_own) = mirror(shown, now).await;
            assert!(not_proved.is_empty(), "{lease:?}");
            assert_eq!(kept_own, [ALICE], "{lease:?}");
            as_they_were(&installed, &second, &keys, "after a sign-in").await;
            said.push(log.naming("this browser keeps its"));
        }
        assert!(said[0] > 0, "{lease:?}: {:?}", log.0.lock());
        assert_eq!(said[0], said[1], "said once: {lease:?}");
    }
}

#[tokio::test]
async fn a_version_with_nothing_of_its_own_gives_way_to_the_agents() {
    let (installed, second) = (agent(InstalledAgent).await, agent(InPageAgent).await);
    installed.has(ALICE, &[1]).await;
    second.has(ALICE, &[1]).await;
    installed.takes_the_lease(1).await;
    let (copy, _) = installed.lend(2).await.unwrap();
    let taken = second.follows(copy, 3).await.unwrap();
    assert!(taken.kept_own.is_empty());
    assert_eq!(
        second.signing_key(ALICE).await,
        installed.signing_key(ALICE).await
    );
}
