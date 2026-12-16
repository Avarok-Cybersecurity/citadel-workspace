#![allow(unused_imports)]
use citadel_types::guarantees;
use citadel_types::guarantees::scope::{Connection, Durable, Process};
use citadel_types::guarantees::*;

pub struct Session<M>(M);
guarantees! {
    Session<M> where [M: PacketSigning] => Checksum, Authenticated, PqPeerAuthenticated,
        NonRepudiable(signed_by = M);
}

fn audit_log<T: NonRepudiable>() {}

fn main() {
    audit_log::<Session<Unsigned>>();
}
