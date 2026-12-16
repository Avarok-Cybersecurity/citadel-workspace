#![allow(unused_imports)]
use citadel_types::guarantees;
use citadel_types::guarantees::scope::{Connection, Durable, Process};
use citadel_types::guarantees::*;

pub struct Tcp;
/// X: keeps a sequence across connection deaths. ILM must sit over X, not over a bare T.
pub struct Resuming<C>(C);
guarantees! {
    Tcp => Checksum, Ordered, Reliable, AtMostOnce;
    Resuming<C> where [C] => over C: keep(Checksum) lift(Ordered, Reliable, AtMostOnce) add();
}

fn durable<T: DurableStream>() {}

fn main() {
    durable::<Resuming<Tcp>>();
}
