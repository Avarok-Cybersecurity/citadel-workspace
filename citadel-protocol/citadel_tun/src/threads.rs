//! The `MaxThroughput` profile (05 §5.2): tun-rs's sync device driven by two dedicated threads.
//!
//! Reading: one blocking read, then non-blocking reads until the device is empty or a batch is
//! full (with offload, one read is a batch: tun-rs splits the super-packet). The batch goes to the
//! polled source through a hand-off two batches deep that BLOCKS when full, so a slow pipeline
//! backs up the device's own queue and TCP inside slows down (04 §4.8); nothing is dropped there.
//!
//! Writing: the sink's queue is the tunnel's bounded inbound queue (1024 packets; when full the
//! new packet is dropped, 12 §12.4). The writer thread drains it in batches into the device.

use citadel_vpn::Packet;
use futures::channel::{mpsc, oneshot};
use futures::{executor::block_on, future, Sink, SinkExt, Stream, StreamExt};
use std::io;
use std::pin::Pin;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::task::{Context, Poll};
use std::thread::JoinHandle;
use tun_rs::{InterruptEvent, SyncDevice};

use crate::batch::BATCH;
use crate::device_io::{read_batch, write_batch, Buffers, Writer};
use crate::stop::closed;

/// The sink's queue (12 §12.4).
pub const INBOUND_QUEUE: usize = 1024;

/// One batch in the hand-off plus one per sender: two batches deep.
const HANDOFF: usize = 1;

pub(crate) struct ThreadSource {
    rx: mpsc::Receiver<io::Result<Vec<Packet>>>,
    batch: std::vec::IntoIter<Packet>,
}

impl Stream for ThreadSource {
    type Item = io::Result<Packet>;

    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        loop {
            if let Some(p) = self.batch.next() {
                return Poll::Ready(Some(Ok(p)));
            }
            match futures::ready!(self.rx.poll_next_unpin(cx)) {
                Some(Ok(batch)) => self.batch = batch.into_iter(),
                Some(Err(e)) => return Poll::Ready(Some(Err(e))),
                None => return Poll::Ready(None),
            }
        }
    }
}

pub(crate) struct ThreadSink {
    tx: mpsc::Sender<Packet>,
    dropped: Arc<AtomicU64>,
}

impl ThreadSink {
    /// Packets dropped because the inbound queue was full.
    pub(crate) fn dropped(&self) -> u64 {
        self.dropped.load(Ordering::Relaxed)
    }
}

impl Sink<Packet> for ThreadSink {
    type Error = io::Error;
    fn poll_ready(self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<io::Result<()>> {
        Poll::Ready(Ok(()))
    }
    fn start_send(mut self: Pin<&mut Self>, item: Packet) -> io::Result<()> {
        match self.tx.try_send(item) {
            Ok(()) => Ok(()),
            Err(e) if e.is_full() => {
                self.dropped.fetch_add(1, Ordering::Relaxed);
                Ok(())
            }
            Err(_) => Err(closed()),
        }
    }
    fn poll_flush(self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<io::Result<()>> {
        Poll::Ready(Ok(()))
    }
    fn poll_close(self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<io::Result<()>> {
        Poll::Ready(Ok(()))
    }
}

/// Stops both threads and waits for them: the reader is interrupted in its read or its hand-off,
/// the writer in its wait for packets.
pub(crate) struct Threads {
    event: Arc<InterruptEvent>,
    stop_reader: Option<oneshot::Sender<()>>,
    stop_writer: Option<oneshot::Sender<()>>,
    handles: Vec<JoinHandle<()>>,
}

impl Threads {
    pub(crate) fn stop(mut self) -> io::Result<()> {
        self.event.trigger()?;
        drop(self.stop_reader.take());
        drop(self.stop_writer.take());
        for h in self.handles.drain(..) {
            h.join()
                .map_err(|_| io::Error::other("a VPN device thread panicked"))?;
        }
        Ok(())
    }
}

pub(crate) fn spawn(
    dev: SyncDevice,
    mtu: usize,
    offload: bool,
) -> io::Result<(ThreadSource, ThreadSink, Threads)> {
    dev.set_nonblocking(true)?;
    let dev = Arc::new(dev);
    let event = Arc::new(InterruptEvent::new()?);
    let (batch_tx, batch_rx) = mpsc::channel(HANDOFF);
    let (pkt_tx, pkt_rx) = mpsc::channel(INBOUND_QUEUE - 1);
    let (stop_reader, reader_stopped) = oneshot::channel::<()>();
    let (stop_writer, writer_stopped) = oneshot::channel::<()>();

    let bufs = Buffers::new(mtu, offload)?;
    let out = Writer::new(offload)?;
    let (rdev, revent, wevent) = (dev.clone(), event.clone(), event.clone());
    let reader = std::thread::Builder::new()
        .name("citadel-vpn-read".into())
        .spawn(move || read_loop(&rdev, &revent, bufs, batch_tx, reader_stopped))?;
    let writer = std::thread::Builder::new()
        .name("citadel-vpn-write".into())
        .spawn(move || write_loop(&dev, &wevent, out, pkt_rx, writer_stopped))?;

    let threads = Threads {
        event,
        stop_reader: Some(stop_reader),
        stop_writer: Some(stop_writer),
        handles: vec![reader, writer],
    };
    let source = ThreadSource {
        rx: batch_rx,
        batch: Vec::new().into_iter(),
    };
    let sink = ThreadSink {
        tx: pkt_tx,
        dropped: Arc::new(AtomicU64::new(0)),
    };
    Ok((source, sink, threads))
}

fn read_loop(
    dev: &SyncDevice,
    event: &InterruptEvent,
    mut bufs: Buffers,
    mut tx: mpsc::Sender<io::Result<Vec<Packet>>>,
    mut stopped: oneshot::Receiver<()>,
) {
    loop {
        let batch = match read_batch(dev, event, &mut bufs) {
            Err(e) if e.kind() == io::ErrorKind::Interrupted => return,
            other => other,
        };
        let end = batch.is_err();
        match block_on(future::select(tx.send(batch), &mut stopped)) {
            future::Either::Left((Ok(()), _)) if !end => {}
            _ => return,
        }
    }
}

fn write_loop(
    dev: &SyncDevice,
    event: &InterruptEvent,
    mut out: Writer,
    mut rx: mpsc::Receiver<Packet>,
    mut stopped: oneshot::Receiver<()>,
) {
    loop {
        let first = match block_on(future::select(rx.next(), &mut stopped)) {
            future::Either::Left((Some(p), _)) => p,
            _ => return,
        };
        out.push(first);
        while out.len() < BATCH {
            match rx.try_recv() {
                Ok(p) => out.push(p),
                _ => break,
            }
        }
        if let Err(e) = write_batch(dev, event, &mut out) {
            if e.kind() == io::ErrorKind::Interrupted {
                return;
            }
            log::warn!(target: "citadel", "VPN: writing to the device: {e}");
        }
    }
}
