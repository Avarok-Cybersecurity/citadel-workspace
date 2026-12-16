#![allow(unused_imports)]
use citadel_types::guarantees;
use citadel_types::guarantees::scope::{Connection, Durable, Process};
use citadel_types::guarantees::*;

use std::time::Duration;
pub struct Tcp;
guarantees! { Tcp => Checksum, Ordered, Reliable, AtMostOnce; }

pub struct Never;
impl Backoff for Never {
    fn delay(&self, _: u32) -> Option<Duration> { None }
}
pub struct Policy;
impl ResumePolicy for Policy {
    fn grace(&self) -> Duration { Duration::ZERO }
    fn journal_frames(&self) -> u64 { 1 }
    fn journal_bytes(&self) -> u64 { 1 }
    type Retry = Never;
    fn retry(&self) -> &Never { &Never }
}

impl Resumable for Tcp {
    type Resume = Policy;
    fn resume_policy(&self) -> &Policy { &Policy }
}

fn main() {}
