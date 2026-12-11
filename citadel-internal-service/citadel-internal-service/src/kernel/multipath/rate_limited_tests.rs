//! `C2sServerPath` asks again, after the stated waits, while the server answers `RateLimited`,
//! and hands the refusal up once the stated tries are spent.

use super::server_path_tests::TEST_BACKOFF;
use super::tests::linked;
use super::{C2sError, C2sServerPath, RateLimitBackoff, Sleeper};
use citadel_multipath::path::Mailbox;
use citadel_multipath::server::{Answer, Refusal, ServerFrame};
use citadel_multipath::{Cursor, Frame, FrameLink};
use std::future::Future;
use std::sync::{Arc, Mutex};

/// In-process answers come at once; a path that stopped asking fails here instead of hanging.
async fn within<F: Future>(f: F) -> F::Output {
    tokio::time::timeout(std::time::Duration::from_secs(5), f)
        .await
        .expect("the path stopped asking")
}

/// Records each wait instead of waiting.
#[derive(Clone, Default)]
struct Waits(Arc<Mutex<Vec<u64>>>);

impl Sleeper for Waits {
    fn sleep_ms(&self, ms: u64) -> impl Future<Output = ()> + Send {
        self.0.lock().unwrap().push(ms);
        std::future::ready(())
    }
}

/// The server's side: answers `limited` requests `RateLimited`, then one `Acked` if `then_ack`.
/// Returns how many it was asked.
async fn server_limiting(mut server: impl FrameLink, limited: usize, then_ack: bool) -> usize {
    let answers = limited + usize::from(then_ack);
    for asked in 1..=answers {
        let Ok(frame) = server.recv().await else {
            panic!("no request");
        };
        let Ok(ServerFrame::Request { id, .. }) = ServerFrame::decode(&frame.0) else {
            panic!("not a request");
        };
        let answer = if asked <= limited {
            Err(Refusal::RateLimited)
        } else {
            Ok(Answer::Acked)
        };
        let reply = ServerFrame::Reply { id, answer }.encode();
        assert!(server.send(Frame(reply)).await.is_ok(), "reply");
    }
    answers
}

#[tokio::test]
async fn a_rate_limited_operation_is_asked_again_after_doubling_waits() {
    let (client, server, _) = linked();
    let waits = Waits::default();
    let mut path = C2sServerPath::new(client, TEST_BACKOFF, waits.clone());
    let (acked, asked) =
        within(async { futures::join!(path.ack(Cursor(1)), server_limiting(server, 2, true)) })
            .await;
    assert_eq!(acked, Ok(()));
    assert_eq!(asked, 3);
    let first = TEST_BACKOFF.first_ms;
    assert_eq!(*waits.0.lock().unwrap(), [first, first * 2]);
}

#[tokio::test]
async fn the_refusal_is_handed_up_once_the_tries_are_spent() {
    let (client, server, _) = linked();
    let waits = Waits::default();
    let mut path = C2sServerPath::new(client, TEST_BACKOFF, waits.clone());
    let tries = TEST_BACKOFF.attempts as usize;
    let (refused, asked) = within(async {
        futures::join!(path.ack(Cursor(1)), server_limiting(server, tries, false))
    })
    .await;
    assert_eq!(refused, Err(C2sError::Refused(Refusal::RateLimited)));
    assert_eq!(asked, tries);
    assert_eq!(waits.0.lock().unwrap().len(), tries - 1);
}

#[test]
fn the_wait_doubles_up_to_its_cap() {
    let backoff = RateLimitBackoff {
        first_ms: 250,
        max_ms: 2_000,
        attempts: 9,
    };
    let waits: Vec<u64> = (0..6).map(|n| backoff.delay_ms(n)).collect();
    assert_eq!(waits, [250, 500, 1_000, 2_000, 2_000, 2_000]);
    assert_eq!(backoff.delay_ms(u32::MAX), 2_000);
}
