//! What is kept of a connection and of one account's ask.

use super::{LinkId, Whose};
use citadel_io::time::Instant;
use std::collections::BTreeSet;

#[derive(Clone, Debug)]
pub struct Link {
    pub whose: Whose,
    /// The last round it said; `None` until it said one.
    pub(super) heard: Option<u64>,
    /// The computers it asks to be confirmed to.
    pub(super) asks: BTreeSet<u64>,
    /// The rooms its exit is offered to, while its exit is offered.
    pub(super) offered_in: Option<Vec<String>>,
    pub(super) ended: Option<Instant>,
}

impl Link {
    pub(super) fn of(whose: Whose) -> Self {
        Self {
            whose,
            heard: None,
            asks: BTreeSet::new(),
            offered_in: None,
            ended: None,
        }
    }
}

/// One account at one computer.
#[derive(Clone, Debug)]
pub(super) struct Asked {
    pub(super) user_id: String,
    /// The account's connections that ask for it.
    pub(super) by: BTreeSet<LinkId>,
    /// Since when none does. Kept so that the computer hears of it.
    pub(super) withdrawn: Option<Instant>,
    /// The computer was last told that it may not, or asks no more.
    pub(super) told_no: bool,
}

impl Asked {
    pub(super) fn by(user_id: &str) -> Self {
        Self {
            user_id: user_id.to_string(),
            by: BTreeSet::new(),
            withdrawn: None,
            told_no: false,
        }
    }
}
