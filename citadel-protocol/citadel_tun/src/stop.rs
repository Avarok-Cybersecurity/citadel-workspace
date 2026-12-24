//! The signal the guard gives a device's source and sink when it closes the device: the source
//! ends, the sink refuses, and both are woken if they were waiting.

use futures::task::AtomicWaker;
use std::io;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::task::Context;

#[derive(Default)]
pub(crate) struct Stop {
    stopped: AtomicBool,
    source: AtomicWaker,
    sink: AtomicWaker,
}

impl Stop {
    pub(crate) fn new() -> Arc<Self> {
        Arc::new(Self::default())
    }

    pub(crate) fn stop(&self) {
        self.stopped.store(true, Ordering::Release);
        self.source.wake();
        self.sink.wake();
    }

    /// For a source: true once stopped; otherwise registers to be woken by [`Self::stop`].
    pub(crate) fn source_stopped(&self, cx: &mut Context<'_>) -> bool {
        self.source.register(cx.waker());
        self.stopped.load(Ordering::Acquire)
    }

    /// For a sink: an error once stopped; otherwise registers to be woken by [`Self::stop`].
    pub(crate) fn sink_open(&self, cx: &mut Context<'_>) -> io::Result<()> {
        self.sink.register(cx.waker());
        self.check()
    }

    pub(crate) fn check(&self) -> io::Result<()> {
        if self.stopped.load(Ordering::Acquire) {
            return Err(closed());
        }
        Ok(())
    }
}

pub(crate) fn closed() -> io::Error {
    io::Error::new(io::ErrorKind::BrokenPipe, "the VPN device was closed")
}
