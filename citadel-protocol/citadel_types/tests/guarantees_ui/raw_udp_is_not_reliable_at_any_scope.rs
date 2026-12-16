#![allow(unused_imports)]
use citadel_types::guarantees;
use citadel_types::guarantees::scope::{Connection, Durable, Process};
use citadel_types::guarantees::*;

pub struct RawUdp;
pub struct Resuming<C>(C);
pub struct Logged<C>(C);
guarantees! {
    RawUdp => Framed;
    Resuming<C> where [C] => over C: keep(Checksum, Framed) lift(Ordered, Reliable, AtMostOnce) add();
    Logged<C> where [C] => over C: keep(Checksum, Framed) lift(Ordered, Reliable, AtMostOnce) add();
}

fn reliable<S: guarantees::scope::Scope, T: Reliable<S>>() {}

fn main() {
    reliable::<Connection, RawUdp>();
    reliable::<Process, Resuming<RawUdp>>();
    reliable::<Durable, Logged<Resuming<RawUdp>>>();
}
