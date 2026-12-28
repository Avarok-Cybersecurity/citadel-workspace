//! `async` in an app: [`spawn`] a future that awaits [`crate::Pending`]s and the calls of
//! [`crate::fs`]. Tasks run after the app's own method returned, one at a time and never while the
//! app is borrowed; a task reaches the app through [`spawn_then`].

use crate::pending;
use std::any::Any;
use std::cell::{Cell, RefCell};
use std::collections::BTreeMap;
use std::future::{poll_fn, Future};
use std::pin::Pin;
use std::sync::Arc;
use std::task::{Context, Poll, Wake, Waker};

type Running = Pin<Box<dyn Future<Output = ()>>>;

thread_local! {
    static TASKS: RefCell<BTreeMap<u64, Running>> = const { RefCell::new(BTreeMap::new()) };
    static NEXT: Cell<u64> = const { Cell::new(0) };
    /// Tasks waiting for the host's next call into the app, and which call this is.
    static PARKED: RefCell<Vec<Waker>> = const { RefCell::new(Vec::new()) };
    static TURN: Cell<u64> = const { Cell::new(0) };
}

struct Id(u64);

impl Wake for Id {
    fn wake(self: Arc<Self>) {
        let id = self.0;
        pending::spawn(Box::new(move |_| run(id)));
    }
}

fn run(id: u64) {
    let Some(mut task) = TASKS.with(|t| t.borrow_mut().remove(&id)) else {
        return;
    };
    let waker = Waker::from(Arc::new(Id(id)));
    if task
        .as_mut()
        .poll(&mut Context::from_waker(&waker))
        .is_pending()
    {
        TASKS.with(|t| t.borrow_mut().insert(id, task));
    }
}

/// Runs `future` to its end, from after the app's current method on.
pub fn spawn(future: impl Future<Output = ()> + 'static) {
    let id = NEXT.with(|n| n.replace(n.get() + 1));
    TASKS.with(|t| t.borrow_mut().insert(id, Box::pin(future)));
    pending::spawn(Box::new(move |_| run(id)));
}

pub(crate) fn with_app(f: impl FnOnce(&mut dyn Any) + 'static) {
    pending::spawn(Box::new(f));
}

/// Runs `future`, then `then` with the app and what the future answered. `A` must be the app's
/// own type.
pub fn spawn_then<A: 'static, T: 'static>(
    future: impl Future<Output = T> + 'static,
    then: impl FnOnce(&mut A, T) + 'static,
) {
    spawn(async move {
        let answer = future.await;
        with_app(move |app| {
            let app = app
                .downcast_mut::<A>()
                .expect("task::spawn_then names the app's own type");
            then(app, answer);
        });
    });
}

/// Until the host next calls the app with something other than a reply: a frame or an event.
pub async fn next_turn() {
    let now = TURN.with(Cell::get);
    poll_fn(|cx| {
        if TURN.with(Cell::get) != now {
            return Poll::Ready(());
        }
        PARKED.with(|p| p.borrow_mut().push(cx.waker().clone()));
        Poll::Pending
    })
    .await
}

/// The host called the app.
pub(crate) fn turn() {
    TURN.with(|t| t.set(t.get() + 1));
    for waker in PARKED.with(|p| std::mem::take(&mut *p.borrow_mut())) {
        waker.wake();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::rc::Rc;

    #[test]
    fn a_task_runs_after_the_method_and_hands_its_answer_to_the_app() {
        let seen = Rc::new(Cell::new(0));
        let inside = seen.clone();
        spawn_then(
            async move {
                inside.set(1);
                next_turn().await;
                inside.set(2);
                7
            },
            |app: &mut Vec<i32>, answer| app.push(answer),
        );
        assert_eq!(seen.get(), 0, "not while the app's method runs");
        let mut app: Vec<i32> = Vec::new();
        pending::drain(&mut app);
        assert_eq!((seen.get(), app.len()), (1, 0));
        pending::drain(&mut app);
        assert_eq!(seen.get(), 1, "a drain is no turn");
        turn();
        pending::drain(&mut app);
        assert_eq!((seen.get(), app), (2, vec![7]));
    }
}
