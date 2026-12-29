//! The queue and its reader, with the operating system replaced: only a scripted one can fail on
//! demand, block, or count its reads. The real one is in system_tests.rs.

use super::*;
use crate::io_interface::local_owner::Protocol;
use std::sync::mpsc as std_mpsc;

const ME: u32 = 501;

fn from_port(port: u16) -> Connection {
    let at = |port| std::net::SocketAddr::from(([127, 0, 0, 1], port));
    Connection::new(Protocol::Tcp, at(port), at(40123))
}

/// Answers from a script; what it was asked, read by read, comes out of the receiver.
struct Scripted<F> {
    answer: F,
    reads: std_mpsc::Sender<Vec<u16>>,
}

impl<F: FnMut(&Connection) -> Lookup + Send + 'static> ConnectionOwners for Scripted<F> {
    fn owners(&mut self, asked: &[Connection]) -> Vec<Lookup> {
        let _ = self
            .reads
            .send(asked.iter().map(|c| c.client.port).collect());
        asked.iter().map(&mut self.answer).collect()
    }
}

fn scripted(
    answer: impl FnMut(&Connection) -> Lookup + Send + 'static,
) -> (OwnerCheck, std_mpsc::Receiver<Vec<u16>>) {
    let (reads, seen) = std_mpsc::channel();
    (
        OwnerCheck::asking(Scripted { answer, reads }, ME).unwrap(),
        seen,
    )
}

#[tokio::test]
async fn an_answer_reaches_the_connection_it_is_about() {
    let (check, _) = scripted(|c| Ok(vec![if c.client.port == 1 { ME } else { 7 }]));
    let (mine, others) = tokio::join!(check.admit(from_port(1)), check.admit(from_port(2)));
    assert_eq!((mine, others), (Ok(()), Err(Refusal::OtherUser(7))));
}

/// A caller whose own end is closed.
struct Gone(Connection);
impl Caller for Gone {
    fn connection(&self) -> Connection {
        self.0
    }
    fn has_gone(&self) -> bool {
        true
    }
}

/// Whoever it was, nobody is there any more: refused as before, under a reason of its own.
#[tokio::test]
async fn a_caller_that_is_not_found_and_has_gone_is_told_apart() {
    let (check, reads) = scripted(|_| Ok(vec![]));
    let told = check.admit(Gone(from_port(1))).await;
    assert_eq!(told, Err(Refusal::Gone));
    assert_eq!(reads.try_iter().count(), 3, "looked for as any other");
    let told = check.admit(from_port(1)).await;
    assert_eq!(told, Err(Refusal::NotFound), "still there, and nobody's");
}

/// Having gone never turns another user's connection into anything else.
#[tokio::test]
async fn an_owner_that_is_known_is_judged_whether_it_has_gone_or_not() {
    let (check, _) = scripted(|c| Ok(vec![if c.client.port == 1 { ME } else { 7 }]));
    let theirs = check.admit(Gone(from_port(2))).await;
    assert_eq!(theirs, Err(Refusal::OtherUser(7)));
    assert_eq!(check.admit(Gone(from_port(1))).await, Ok(()));
}

#[tokio::test]
async fn a_socket_missed_once_is_looked_for_again_and_no_more_than_that() {
    let mut looks = 0;
    let (check, _) = scripted(move |_| {
        looks += 1;
        Ok(if looks == 1 { vec![] } else { vec![ME] })
    });
    assert_eq!(check.admit(from_port(1)).await, Ok(()));

    let (check, reads) = scripted(|_| Ok(vec![]));
    assert_eq!(check.admit(from_port(1)).await, Err(Refusal::NotFound));
    assert_eq!(reads.try_iter().count(), 3);
}

/// Another user and a failure are answers, not misses: asking again would only cost reads.
#[tokio::test]
async fn an_answer_is_not_asked_for_twice() {
    for answer in [Ok(vec![7]), Ok(vec![ME, ME]), Err(LookupError::Changing)] {
        let (check, reads) = scripted(move |_| answer.clone());
        assert!(check.admit(from_port(1)).await.is_err());
        assert_eq!(reads.try_iter().count(), 1);
    }
}

#[tokio::test]
async fn a_reader_that_has_stopped_refuses() {
    let (check, _) = scripted(|_| panic!("the reader stops here, on purpose"));
    for _ in 0..2 {
        assert!(matches!(
            check.admit(from_port(1)).await,
            Err(Refusal::LookupFailed(_))
        ));
    }
}

/// While one program opens connections as fast as it can, the person's page waits for the read in
/// progress and its own, not for one read each of the flood. Each read is held until everybody
/// who can wait for the next one does, so what is counted does not depend on the machine's speed.
/// One thread runs the callers: seen from here, a question is in the queue or not asked yet.
#[tokio::test]
async fn a_flood_does_not_keep_the_persons_page_out() {
    const PAGE: u16 = 1;
    const FLOOD: usize = 64;
    let (go_on, held) = std_mpsc::channel();
    let (check, reads) = scripted(move |c| {
        if c.client.port == HELD {
            held.recv().unwrap();
        }
        Ok(vec![if c.client.port == PAGE { ME } else { 7 }])
    });
    let ask = |port| {
        let check = check.clone();
        tokio::spawn(async move { check.admit(from_port(port)).await })
    };
    for _ in 0..20 {
        let in_progress = ask(HELD);
        assert_eq!(next_read(&reads).await, [HELD]);
        let flood: Vec<_> = (0..FLOOD).map(|n| ask(1000 + n as u16)).collect();
        until_waiting(&check, FLOOD).await;
        let page = ask(PAGE);
        until_waiting(&check, FLOOD + 1).await;
        go_on.send(()).unwrap();

        let after_it = next_read(&reads).await;
        assert_eq!(after_it.len(), FLOOD + 1, "one read answers them all");
        assert_eq!(after_it.last(), Some(&PAGE));
        assert_eq!(page.await.unwrap(), Ok(()));
        for refused in flood.into_iter().chain([in_progress]) {
            assert_eq!(refused.await.unwrap(), Err(Refusal::OtherUser(7)));
        }
        assert_eq!(reads.try_iter().count(), 0, "nobody was asked about twice");
    }
}

/// The connection whose read lasts until it is let go on.
const HELD: u16 = 2;

async fn next_read(reads: &std_mpsc::Receiver<Vec<u16>>) -> Vec<u16> {
    loop {
        match reads.try_recv() {
            Ok(read) => return read,
            Err(_) => tokio::task::yield_now().await,
        }
    }
}

/// Until `many` questions are in the queue.
async fn until_waiting(check: &OwnerCheck, many: usize) {
    let Mode::SameUser { reader, .. } = &check.mode else {
        unreachable!("`scripted` asks")
    };
    while reader.max_capacity() - reader.capacity() < many {
        tokio::task::yield_now().await;
    }
}

#[tokio::test]
async fn any_user_asks_nothing() {
    assert_eq!(OwnerCheck::any_user().admit(from_port(1)).await, Ok(()));
}
