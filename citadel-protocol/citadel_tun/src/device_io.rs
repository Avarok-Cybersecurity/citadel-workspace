//! The blocking reads and writes of the `MaxThroughput` threads, with and without offload. Each
//! call can be interrupted by the guard's [`InterruptEvent`].

use bytes::BytesMut;
use citadel_vpn::Packet;
use std::io;
use tun_rs::{InterruptEvent, SyncDevice};

use crate::batch::{ready_read, take_read, BATCH};

/// A read's buffers, allocated once per thread.
pub(crate) enum Buffers {
    Plain {
        buf: BytesMut,
        size: usize,
    },
    #[cfg(target_os = "linux")]
    Offload(crate::batch::RecvBatch),
}

#[cfg(not(target_os = "linux"))]
fn no_offload_here() -> io::Error {
    io::Error::new(io::ErrorKind::Unsupported, "offload exists only on Linux")
}

impl Buffers {
    /// `read` is the largest packet a plain read can return.
    pub(crate) fn new(read: usize, offload: bool) -> io::Result<Self> {
        if !offload {
            return Ok(Buffers::Plain {
                buf: BytesMut::new(),
                size: read,
            });
        }
        #[cfg(target_os = "linux")]
        return Ok(Buffers::Offload(crate::batch::RecvBatch::new(read)));
        #[cfg(not(target_os = "linux"))]
        Err(no_offload_here())
    }
}

/// One batch: a blocking read, then reads that do not block until the device is empty or the
/// batch is full. With offload, the one read is the batch.
pub(crate) fn read_batch(
    dev: &SyncDevice,
    event: &InterruptEvent,
    bufs: &mut Buffers,
) -> io::Result<Vec<Packet>> {
    match bufs {
        Buffers::Plain { buf, size } => {
            let mut out = Vec::with_capacity(BATCH);
            ready_read(buf, *size);
            let n = dev.recv_intr(&mut buf[..], event)?;
            let Some(first) = take_read(buf, n) else {
                return Err(io::Error::from(io::ErrorKind::UnexpectedEof));
            };
            out.push(first);
            while out.len() < BATCH {
                ready_read(buf, *size);
                match dev.recv(&mut buf[..]) {
                    Ok(n) => match take_read(buf, n) {
                        Some(p) => out.push(p),
                        None => break,
                    },
                    Err(e) if e.kind() == io::ErrorKind::WouldBlock => break,
                    Err(e) => return Err(e),
                }
            }
            Ok(out)
        }
        #[cfg(target_os = "linux")]
        Buffers::Offload(b) => {
            let n = dev.recv_multiple_intr(&mut b.original, &mut b.bufs, &mut b.sizes, 0, event)?;
            Ok(b.packets(n).collect())
        }
    }
}

/// What the writer thread has collected for one write.
pub(crate) enum Writer {
    Plain(Vec<Packet>),
    #[cfg(target_os = "linux")]
    Offload(crate::batch::SendBatch, Box<tun_rs::GROTable>),
}

impl Writer {
    pub(crate) fn new(offload: bool) -> io::Result<Self> {
        if !offload {
            return Ok(Writer::Plain(Vec::with_capacity(BATCH)));
        }
        #[cfg(target_os = "linux")]
        return Ok(Writer::Offload(
            crate::batch::SendBatch::with_capacity(BATCH),
            Box::new(tun_rs::GROTable::new()),
        ));
        #[cfg(not(target_os = "linux"))]
        Err(no_offload_here())
    }

    pub(crate) fn push(&mut self, p: Packet) {
        match self {
            Writer::Plain(v) => v.push(p),
            #[cfg(target_os = "linux")]
            Writer::Offload(b, _) => b.push(&p),
        }
    }

    pub(crate) fn len(&self) -> usize {
        match self {
            Writer::Plain(v) => v.len(),
            #[cfg(target_os = "linux")]
            Writer::Offload(b, _) => b.len(),
        }
    }
}

/// Writes and empties the batch. Every packet is tried; the first error is returned.
pub(crate) fn write_batch(
    dev: &SyncDevice,
    event: &InterruptEvent,
    out: &mut Writer,
) -> io::Result<()> {
    match out {
        Writer::Plain(v) => {
            let mut first = Ok(());
            for p in v.drain(..) {
                if let Err(e) = dev.send_intr(&p.0, event) {
                    if e.kind() == io::ErrorKind::Interrupted {
                        return Err(e);
                    }
                    if first.is_ok() {
                        first = Err(e);
                    }
                }
            }
            first
        }
        #[cfg(target_os = "linux")]
        Writer::Offload(b, gro) => {
            let r = dev.send_multiple_intr(gro, &mut b.bufs, crate::batch::HEADROOM, event);
            b.clear();
            r.map(|_| ())
        }
    }
}
