#![allow(unused_imports)]
use citadel_types::guarantees;
use citadel_types::guarantees::scope::{Connection, Durable, Process};
use citadel_types::guarantees::*;

pub struct MyCarrier;
impl Checksum for MyCarrier {}
impl Reliable<Connection> for MyCarrier {}

fn main() {}
