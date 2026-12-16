#![allow(unused_imports)]
use citadel_types::guarantees;
use citadel_types::guarantees::scope::{Connection, Durable, Process};
use citadel_types::guarantees::*;

pub struct Tcp;
/// Holds a connection and keeps what it gives, but resends nothing across its death.
pub struct Holder<C>(C);
guarantees! {
    Tcp => Checksum, Ordered, Reliable, AtMostOnce;
    Holder<C> where [C] => over C: keep(Checksum, Ordered, Reliable, AtMostOnce) lift() add();
}

fn across_connections<T: Reliable<Process>>() {}

fn main() {
    across_connections::<Holder<Tcp>>();
}
