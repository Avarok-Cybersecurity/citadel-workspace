//! The exchange with the kernel, its side scripted: a kernel without the query, one whose list
//! keeps changing. The real kernel answers in system_tests.rs.

use super::super::linux_wire::tests::{done, error, message, socket, told};
use super::*;
use std::collections::VecDeque;
use std::net::SocketAddr;

const ENOENT: i32 = 2;
const EPERM: i32 = 1;

/// Datagrams to give back, built for the sequence number asked with.
struct Script {
    asked: usize,
    replies: VecDeque<fn(u32) -> Vec<u8>>,
    seq: u32,
}

impl Kernel for Script {
    fn send(&mut self, request: &[u8]) -> Result<(), LookupError> {
        self.asked += 1;
        self.seq = u32::from_ne_bytes(request[8..12].try_into().unwrap());
        Ok(())
    }
    fn receive(&mut self) -> Result<Vec<u8>, LookupError> {
        let reply = self
            .replies
            .pop_front()
            .expect("asked for more than there was");
        Ok(reply(self.seq))
    }
}

fn answer(protocol: Protocol, replies: &[fn(u32) -> Vec<u8>]) -> (Lookup, usize) {
    let at = |port| SocketAddr::from(([127, 0, 0, 1], port));
    let asked = Connection::new(protocol, at(50_001), at(40_123));
    let mut script = Script {
        asked: 0,
        replies: replies.iter().copied().collect(),
        seq: 0,
    };
    let found = look_up(&mut script, &asked, &mut 0);
    assert!(script.replies.is_empty(), "an answer was left unread");
    (found, script.asked)
}

fn mine(seq: u32) -> Vec<u8> {
    socket(seq, &told(1000, 7))
}
fn none(seq: u32) -> Vec<u8> {
    error(seq, ENOENT)
}
fn refused(seq: u32) -> Vec<u8> {
    error(seq, EPERM)
}
fn changed(seq: u32) -> Vec<u8> {
    message(3, 0x10, seq, &[0; 4])
}

#[test]
fn tcp_is_one_question() {
    assert_eq!(answer(Protocol::Tcp, &[mine]), (Ok(vec![1000]), 1));
}

/// "No such entry" means the caller has gone when the agent's own end is there, and a kernel
/// without the query when that is missing too.
#[test]
fn a_caller_that_left_and_a_kernel_without_the_query_are_told_apart() {
    assert_eq!(answer(Protocol::Tcp, &[none, mine]).0, Ok(vec![]));
    let missing = answer(Protocol::Tcp, &[none, none]).0;
    assert!(matches!(missing, Err(LookupError::Unavailable(_))));
    let missing = answer(Protocol::Udp, &[none]).0;
    assert!(matches!(missing, Err(LookupError::Unavailable(_))));
}

#[test]
fn udp_searches_both_families_to_the_end_of_each_list() {
    assert_eq!(
        answer(Protocol::Udp, &[mine, done, done]),
        (Ok(vec![1000]), 2)
    );
    let twice: fn(u32) -> Vec<u8> = |seq| socket(seq, &told(1001, 8));
    let both = answer(Protocol::Udp, &[mine, done, twice, done]).0;
    assert_eq!(both, Ok(vec![1000, 1001]));
}

#[test]
fn a_list_that_keeps_changing_is_given_up() {
    assert_eq!(
        answer(Protocol::Udp, &[changed, mine, done, done]).0,
        Ok(vec![1000])
    );
    assert_eq!(
        answer(Protocol::Udp, &[changed as fn(u32) -> Vec<u8>; TRIES]),
        (Err(LookupError::Changing), TRIES)
    );
}

#[test]
fn a_kernel_that_refuses_is_an_error() {
    for protocol in [Protocol::Tcp, Protocol::Udp] {
        let found = answer(protocol, &[refused]).0;
        assert!(matches!(found, Err(LookupError::Failed(_))), "{found:?}");
    }
}
