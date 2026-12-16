#![allow(unused_imports)]
use citadel_types::guarantees;
use citadel_types::guarantees::scope::{Connection, Durable, Process};
use citadel_types::guarantees::*;

pub struct Session;
guarantees! { Session => Checksum, AtMostOnce, Authenticated, ReplayProtected(WINDOW = 1024); }

// The class of the C2S journal's old 8192-frame bound over a 1024-packet window.
const _: () = assert_journal_fits::<Session>(8192);

fn main() {}
