//! Group relays the server slows on purpose, so a later message is ready first.

use super::*;

static SLOW_RELAYS: OnceLock<Mutex<HashMap<u64, SlowRelay>>> = OnceLock::new();
static SLOW_ANSWERS: OnceLock<Mutex<HashMap<u64, std::time::Duration>>> = OnceLock::new();

#[derive(Clone, Copy)]
struct SlowRelay {
    every: u64,
    by: std::time::Duration,
    seen: u64,
}

/// Makes the server take `by` longer over every `every`th group message `sender` sends, until
/// the returned guard is dropped: a later message is then ready first, and only the order the
/// server keeps puts it back in line.
pub fn slow_group_messages_from(sender: u64, every: u64, by: std::time::Duration) -> SlowRelays {
    let slow = SlowRelay { every, by, seen: 0 };
    let _ = lock(&SLOW_RELAYS, HashMap::new).insert(sender, slow);
    SlowRelays { sender }
}

/// A slowdown placed by [`slow_group_messages_from`]. Dropping it ends the slowdown.
pub struct SlowRelays {
    sender: u64,
}

impl Drop for SlowRelays {
    fn drop(&mut self) {
        let _ = lock(&SLOW_RELAYS, HashMap::new).remove(&self.sender);
    }
}

/// Called by the server before it relays a group message from `sender`.
pub(crate) async fn before_group_relay(sender: u64) {
    window::relay_held(sender).await;
    let delay = {
        let mut slow = lock(&SLOW_RELAYS, HashMap::new);
        slow.get_mut(&sender).and_then(|slow| {
            slow.seen += 1;
            (slow.seen % slow.every == 1 % slow.every).then_some(slow.by)
        })
    };
    if let Some(delay) = delay {
        citadel_io::time::sleep(delay).await;
    }
}

/// Makes the server take `by` longer over its answer to each group message `sender` sends, after
/// the message is fanned out and before the answer is written, until the returned guard drops.
pub fn slow_group_answers_to(sender: u64, by: std::time::Duration) -> SlowAnswers {
    let _ = lock(&SLOW_ANSWERS, HashMap::new).insert(sender, by);
    SlowAnswers { sender }
}

/// A slowdown placed by [`slow_group_answers_to`]. Dropping it ends the slowdown.
pub struct SlowAnswers {
    sender: u64,
}

impl Drop for SlowAnswers {
    fn drop(&mut self) {
        let _ = lock(&SLOW_ANSWERS, HashMap::new).remove(&self.sender);
    }
}

/// Called by the server once it has fanned out a group message from `sender`, before it answers.
pub(crate) async fn before_group_answer(sender: u64) {
    let delay = lock(&SLOW_ANSWERS, HashMap::new).get(&sender).copied();
    if let Some(delay) = delay {
        citadel_io::time::sleep(delay).await;
    }
}
