use super::*;
use crate::kernel::apps::settings::AGENT_KEY_PREFIX;
use crate::kernel::conversations::kv::MemoryKv;
use futures::FutureExt;
use std::cell::{Cell, RefCell};

/// An exit that runs for `looks` looks, serving `users` at each, and whom it had reached.
fn runs(store: &MemoryKv, looks: u32, users: &[u64]) -> Vec<u64> {
    let (reached, left) = (RefCell::new(Vec::new()), Cell::new(looks));
    let wait = |_| {
        let over = left.get() == 0;
        left.set(left.get().saturating_sub(1));
        async move {
            if over {
                std::future::pending::<()>().await;
            }
        }
    };
    let reach = |peer| reached.borrow_mut().push(peer);
    let ended = keep(store, || users.to_vec(), reach, wait).now_or_never();
    assert!(ended.is_none(), "it runs until it is dropped");
    reached.into_inner()
}

fn past_the_reach() -> u32 {
    u32::try_from(REACH_FOR.as_secs() / LOOK_EVERY.as_secs()).unwrap() + 1
}

/// Control: leave the reaching out of `keep` -> nobody is reached.
#[test]
fn an_exit_that_starts_again_reaches_whom_it_served() {
    let store = MemoryKv::default();
    assert_eq!(runs(&store, 1, &[7, 9]), [0; 0], "it served nobody before");
    assert_eq!(runs(&store, 0, &[]), [7, 9]);
    assert!(SERVED.starts_with(AGENT_KEY_PREFIX), "no window reads it");
}

/// Control: keep `users()` alone -> an agent that starts twice in a minute reaches nobody.
#[test]
fn one_who_is_not_back_yet_is_reached_by_the_next_start_too() {
    let store = MemoryKv::default();
    runs(&store, 1, &[7, 9]);
    runs(&store, 1, &[9]);
    assert_eq!(runs(&store, 0, &[]), [7, 9]);
}

#[test]
fn one_who_left_is_not_reached_again() {
    let store = MemoryKv::default();
    runs(&store, 1, &[7, 9]);
    runs(&store, past_the_reach(), &[9]);
    assert_eq!(runs(&store, 0, &[]), [9]);
}

#[tokio::test]
async fn a_list_that_is_unreadable_reaches_nobody_and_is_replaced() {
    let store = MemoryKv::default();
    store.set(SERVED, b"?".to_vec()).await.unwrap();
    assert_eq!(runs(&store, 1, &[7]), [0; 0]);
    assert_eq!(runs(&store, 0, &[]), [7]);
}
