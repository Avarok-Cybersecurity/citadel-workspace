//! What a call's fragments look like on the wire, and how large a frame may be.

use citadel_sdk::citadel_media::MediaConfig;

/// Wire tunables. Sized rather than guessed:
///
///  * 1000-byte fragments keep a datagram under a 1500-byte MTU once the wire
///    header and the AEAD overhead of the session's security level are added.
///  * 512 KiB frames comfortably fit a 1080p keyframe; anything larger is a bug
///    in the encoder configuration, and rejecting it before allocation is what
///    stops one bad frame exhausting memory.
///  * A 64-frame reorder window and 60 ms of jitter depth are the usual tradeoff
///    point: enough to absorb ordinary network reordering, short enough that the
///    added latency stays under the ~150 ms where conversation starts to feel
///    like a radio call.
pub(crate) const MEDIA_CONFIG: MediaConfig = MediaConfig {
    max_fragment_payload: 1000,
    max_frame_bytes: 512 * 1024,
    max_reorder_window: 64,
    jitter_depth_micros: 60_000,
    max_pending_frames: 256,
};

/// The wire epoch of the session a peer entry installs at `generation`: the low 16 bits of its
/// `media_generation`, the one counter that names a session (A5's binding generation too).
///
/// A receiver compares epochs only within one pump, and a pump lives for one channel, that is
/// one peer connection of the sender. Within it the sender's generation only grows (every open
/// and close bumps it), so a later session's epoch is newer, in serial arithmetic, for 2^15
/// sessions. A sender that restarts its agent comes back on a new connection, to a new pump.
pub(crate) const fn epoch_of(generation: u64) -> u16 {
    generation as u16
}

/// Largest encoded frame a client may submit; advertised in MediaSessionOpened.
pub const MAX_FRAME_BYTES: u32 = MEDIA_CONFIG.max_frame_bytes as u32;
