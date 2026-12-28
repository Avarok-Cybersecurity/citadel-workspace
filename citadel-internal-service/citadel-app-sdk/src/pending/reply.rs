//! `pending.await`, in a task of [`crate::task`].

use super::{wait, Continuation, Decode, Pending, State};
use citadel_app_sdk_types::Refused;
use std::cell::RefCell;
use std::future::{Future, IntoFuture};
use std::pin::Pin;
use std::rc::Rc;
use std::task::{Context, Poll, Waker};

#[derive(Default)]
struct Arrival {
    bytes: Option<Result<Vec<u8>, Refused>>,
    waker: Option<Waker>,
}

/// A [`Pending`] being awaited. Dropping it discards the reply when it comes.
pub struct Reply<T> {
    arrival: Rc<RefCell<Arrival>>,
    decode: Option<Decode<T>>,
}

impl<T: 'static> IntoFuture for Pending<T> {
    type Output = Result<T, Refused>;
    type IntoFuture = Reply<T>;

    fn into_future(mut self) -> Reply<T> {
        let arrival = Rc::new(RefCell::new(Arrival::default()));
        match self.state.take() {
            Some(State::Done(bytes)) => arrival.borrow_mut().bytes = Some(bytes),
            Some(State::Waiting(handle)) => {
                let arrival = arrival.clone();
                let then: Continuation = Box::new(move |_, bytes| {
                    let mut arrival = arrival.borrow_mut();
                    arrival.bytes = Some(bytes);
                    if let Some(waker) = arrival.waker.take() {
                        waker.wake();
                    }
                });
                wait(handle, Some(then));
            }
            None => {}
        }
        Reply {
            arrival,
            decode: self.decode.take(),
        }
    }
}

impl<T> Future for Reply<T> {
    type Output = Result<T, Refused>;

    fn poll(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Self::Output> {
        let bytes = {
            let mut arrival = self.arrival.borrow_mut();
            let Some(bytes) = arrival.bytes.take() else {
                arrival.waker = Some(cx.waker().clone());
                return Poll::Pending;
            };
            bytes
        };
        let decode = self.decode.take().expect("a reply is awaited once");
        Poll::Ready(bytes.and_then(decode))
    }
}
