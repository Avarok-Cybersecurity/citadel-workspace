//! What there is room for, and what a call does with it.

use bytes::BytesMut;
use citadel_sdk::prelude::DatagramLane;
use web_time::Instant;

/// Which lanes take a fragment now.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Room {
    pub paced: bool,
    pub waits: bool,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Next {
    Send(DatagramLane, BytesMut),
    Wait(Wait),
}

/// What there is to wait for; whatever is pushed ends the wait too.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Wait {
    pub until: Option<Instant>,
    pub paced_room: bool,
    pub room: bool,
}
