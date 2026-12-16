#![allow(unused_imports)]
use citadel_types::guarantees;
use citadel_types::guarantees::scope::{Connection, Durable, Process};
use citadel_types::guarantees::*;

pub struct Tcp;
guarantees! { Tcp => Checksum, Reliable(Process); }

fn main() {}
