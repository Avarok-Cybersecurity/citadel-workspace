//! The decision alone, then one look through a port double. The double stands in for exactly
//! the two effects a look has -- reading the outbound queue and depositing in the mailbox -- so
//! what `check` does with their answers is what is tested; the real port is tests_wake.rs's.
use super::*;
use parking_lot::Mutex;

const AFTER: Duration = Duration::from_secs(15);
const BOB: u64 = 2;
const CAROL: u64 = 3;

fn waiting(member: u64, queued_at_ms: u64) -> Unacked {
    Unacked {
        member,
        queued_at_ms,
        invited_to: None,
    }
}

#[test]
fn a_message_unacknowledged_for_less_than_the_wait_wakes_nobody() {
    let mut batches = WakeBatches::default();
    assert!(batches
        .due(&[waiting(BOB, 1_000)], 15_999, AFTER)
        .is_empty());
    assert_eq!(batches.due(&[waiting(BOB, 1_000)], 16_000, AFTER), [BOB]);
}

/// Control: drop the `woken_at_ms` check in `due` → Bob is woken at every look.
#[test]
fn a_batch_wakes_its_member_once_however_long_it_waits_and_grows() {
    let mut batches = WakeBatches::default();
    assert_eq!(batches.due(&[waiting(BOB, 0)], 20_000, AFTER), [BOB]);
    let grown = [waiting(BOB, 0), waiting(BOB, 30_000)];
    for now in [25_000, 60_000, 3_600_000] {
        assert!(
            batches.due(&grown, now, AFTER).is_empty(),
            "woken again at {now}"
        );
    }
}

/// Control: end a batch only when nothing waits → a message sent between the acknowledgement and
/// the next look keeps the old batch open, and that message never wakes anyone.
#[test]
fn a_message_after_the_batch_was_acknowledged_starts_a_new_one() {
    let mut batches = WakeBatches::default();
    assert_eq!(batches.due(&[waiting(BOB, 0)], 20_000, AFTER), [BOB]);
    // Bob opened the app and acknowledged everything; a new message is already waiting.
    let fresh = [waiting(BOB, 21_000)];
    assert!(
        batches.due(&fresh, 22_000, AFTER).is_empty(),
        "woken before it waited"
    );
    assert_eq!(batches.due(&fresh, 36_000, AFTER), [BOB]);
}

#[test]
fn each_member_has_a_batch_of_its_own() {
    let mut batches = WakeBatches::default();
    let both = [waiting(BOB, 0), waiting(CAROL, 10_000)];
    assert_eq!(batches.due(&both, 20_000, AFTER), [BOB]);
    assert_eq!(batches.due(&both, 25_000, AFTER), [CAROL]);
    assert!(batches.due(&both, 30_000, AFTER).is_empty());
}

#[derive(Default)]
struct Port {
    waiting: Mutex<Vec<Unacked>>,
    refuse: Mutex<bool>,
    deposits: Mutex<Vec<u64>>,
    now_ms: Mutex<u64>,
    kept: Mutex<InviteWakes>,
    unreadable: Mutex<bool>,
}

#[async_trait]
impl WakePort for Port {
    async fn unacked(&self) -> Result<Vec<Unacked>, String> {
        Ok(self.waiting.lock().clone())
    }
    async fn wake(&self, member: u64) -> Result<(), String> {
        self.deposits.lock().push(member);
        match *self.refuse.lock() {
            true => Err("the server is unreachable".into()),
            false => Ok(()),
        }
    }
    async fn invite_wakes(&self) -> Result<InviteWakes, String> {
        match *self.unreadable.lock() {
            true => Err("the store is unreadable".into()),
            false => Ok(self.kept.lock().clone()),
        }
    }
    async fn keep_invite_wakes(&self, wakes: &InviteWakes) -> Result<(), String> {
        *self.kept.lock() = wakes.clone();
        Ok(())
    }
    fn now_ms(&self) -> u64 {
        *self.now_ms.lock()
    }
}

/// Control: leave a failed member marked woken (no `not_woken`) → the second look deposits
/// nothing, and Bob is never woken for this batch.
#[tokio::test]
async fn a_wake_that_was_not_deposited_is_tried_at_the_next_look() {
    let port = Port::default();
    *port.waiting.lock() = vec![waiting(BOB, 0)];
    *port.now_ms.lock() = 20_000;
    *port.refuse.lock() = true;
    let mut batches = WakeBatches::default();
    check(&mut batches, &port, AFTER).await;
    *port.refuse.lock() = false;
    check(&mut batches, &port, AFTER).await;
    check(&mut batches, &port, AFTER).await;
    assert_eq!(
        *port.deposits.lock(),
        [BOB, BOB],
        "one failed, one deposited, then none"
    );
}

#[tokio::test]
async fn the_loop_wakes_once_and_ends_with_the_ilm() {
    let port = std::sync::Arc::new(Port::default());
    *port.waiting.lock() = vec![waiting(BOB, 0)];
    *port.now_ms.lock() = 20_000;
    let stopped = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let flag = stopped.clone();
    let looking = tokio::spawn(run(
        Box::new(Shared(port.clone())),
        Duration::from_millis(10),
        AFTER,
        move || flag.load(std::sync::atomic::Ordering::SeqCst),
    ));
    tokio::time::sleep(Duration::from_millis(100)).await;
    stopped.store(true, std::sync::atomic::Ordering::SeqCst);
    tokio::time::timeout(Duration::from_secs(5), looking)
        .await
        .expect("the loop ended")
        .expect("the loop did not panic");
    assert_eq!(*port.deposits.lock(), [BOB]);
}

struct Shared(std::sync::Arc<Port>);

#[async_trait]
impl WakePort for Shared {
    async fn unacked(&self) -> Result<Vec<Unacked>, String> {
        self.0.unacked().await
    }
    async fn wake(&self, member: u64) -> Result<(), String> {
        self.0.wake(member).await
    }
    async fn invite_wakes(&self) -> Result<InviteWakes, String> {
        self.0.invite_wakes().await
    }
    async fn keep_invite_wakes(&self, wakes: &InviteWakes) -> Result<(), String> {
        self.0.keep_invite_wakes(wakes).await
    }
    fn now_ms(&self) -> u64 {
        self.0.now_ms()
    }
}

#[path = "invite_wake_tests.rs"]
mod invitations;
