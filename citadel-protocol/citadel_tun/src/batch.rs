//! Packet framing between the device's buffers and [`Packet`]s, the same for every profile. Pure:
//! no device, so it is tested on any machine.
//!
//! With offload on, the device reads one super-packet and tun-rs splits it into MTU-sized segments
//! across a batch of buffers; writing, each packet sits behind room for the virtio header that
//! tun-rs fills in when it coalesces the batch (05 §5.3).

use bytes::BytesMut;
use citadel_vpn::Packet;

/// The packets one batch carries: tun-rs's IDEAL_BATCH_SIZE (05 §5.4).
pub const BATCH: usize = 128;
/// The read buffer of an offloading device: the virtio header plus the largest IP packet.
pub const OFFLOAD_READ: usize = HEADROOM + 65535;
/// Room in front of a written packet for the virtio header (tun-rs's VIRTIO_NET_HDR_LEN).
pub const HEADROOM: usize = 10;

#[cfg(target_os = "linux")]
const _: () = assert!(HEADROOM == tun_rs::VIRTIO_NET_HDR_LEN && BATCH == tun_rs::IDEAL_BATCH_SIZE);

/// The buffers one offloaded read fills, allocated once.
pub struct RecvBatch {
    pub original: Vec<u8>,
    pub bufs: Vec<BytesMut>,
    pub sizes: Vec<usize>,
}

impl RecvBatch {
    /// `segment` is the largest packet a segment can hold: the device MTU.
    pub fn new(segment: usize) -> Self {
        Self {
            original: vec![0; OFFLOAD_READ],
            bufs: (0..BATCH).map(|_| BytesMut::zeroed(segment)).collect(),
            sizes: vec![0; BATCH],
        }
    }

    /// The first `n` segments of the last read, as packets. Empty segments are not packets.
    pub fn packets(&self, n: usize) -> impl Iterator<Item = Packet> + '_ {
        self.bufs
            .iter()
            .zip(&self.sizes)
            .take(n)
            .filter(|(_, len)| **len > 0)
            .map(|(buf, len)| Packet(BytesMut::from(&buf[..(*len).min(buf.len())])))
    }
}

/// Packets waiting to be written together, each behind [`HEADROOM`] bytes.
#[derive(Default)]
pub struct SendBatch {
    pub bufs: Vec<BytesMut>,
}

impl SendBatch {
    pub fn with_capacity(n: usize) -> Self {
        Self {
            bufs: Vec::with_capacity(n),
        }
    }

    pub fn push(&mut self, packet: &Packet) {
        let mut buf = BytesMut::with_capacity(HEADROOM + packet.0.len());
        buf.resize(HEADROOM, 0);
        buf.extend_from_slice(&packet.0);
        self.bufs.push(buf);
    }

    pub fn len(&self) -> usize {
        self.bufs.len()
    }

    pub fn is_empty(&self) -> bool {
        self.bufs.is_empty()
    }

    pub fn is_full(&self) -> bool {
        self.bufs.len() >= BATCH
    }

    pub fn clear(&mut self) {
        self.bufs.clear();
    }
}

/// A plain read into `buf`: the packet is the first `n` bytes, split off without copying.
/// `None` when the device reported end of file.
pub fn take_read(buf: &mut BytesMut, n: usize) -> Option<Packet> {
    if n == 0 {
        return None;
    }
    let packet = buf.split_to(n.min(buf.len()));
    buf.clear();
    Some(Packet(packet))
}

/// Readies `buf` for a plain read of up to `size` bytes, reusing its allocation where it can.
pub fn ready_read(buf: &mut BytesMut, size: usize) {
    if buf.capacity() < size {
        buf.reserve(size * 16);
    }
    buf.resize(size, 0);
}
