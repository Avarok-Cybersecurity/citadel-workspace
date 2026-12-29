//! Numbers a call's frames and cuts them into fragments.

use super::send_queue::Frame;
use super::MEDIA_CONFIG;
use bytes::BytesMut;
use citadel_sdk::citadel_media::{Packetizer, TrackId};
use citadel_sdk::prelude::NetworkError;
use std::collections::VecDeque;

pub struct Fragments(Packetizer);

impl Fragments {
    pub fn new(epoch: u16) -> Result<Self, NetworkError> {
        Packetizer::new(MEDIA_CONFIG, epoch)
            .map(Self)
            .map_err(|e| NetworkError::msg(format!("invalid media config: {e:?}")))
    }

    /// Leaves out the next `count` numbers of `track`, so that its receiver sees they are missing.
    pub fn skip(&mut self, track: u8, count: u32) {
        let id = TrackId(track);
        let next = self.0.next_sequence(id).wrapping_add(count);
        self.0.set_next_sequence(id, next);
    }

    /// Numbered here and not when pushed, so a receiver sees a gap only where the link lost one.
    pub fn of(&mut self, frame: Frame) -> Result<VecDeque<BytesMut>, NetworkError> {
        let fragments = self
            .0
            .packetize(
                TrackId(frame.track),
                frame.kind,
                frame.timestamp,
                frame.flags,
                frame.payload,
            )
            .map_err(|e| NetworkError::msg(format!("could not packetize frame: {e:?}")))?;
        Ok(fragments
            .map(|fragment| {
                let mut buf = BytesMut::new();
                fragment.write_into(&mut buf);
                buf
            })
            .collect())
    }
}
