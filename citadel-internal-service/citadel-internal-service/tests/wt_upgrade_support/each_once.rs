//! The upgrade test's echo check: every message sent came back exactly once.
//!
//! Compared as multisets. The agent runs each request as its own task, so it does not keep
//! order across separate requests; applications get order from ILM, which numbers messages
//! before they reach the agent and delivers them by number (inbound.rs). ILM's tests and the
//! protocol's migrate tests cover order; this check covers loss and repeats.

use citadel_internal_service_types::InternalServiceResponse;
use citadel_io::tokio::{self, time::Instant};
use futures::{Stream, StreamExt};
use std::time::Duration;

/// Panics unless the echoes in `heard` starting with `tag` are exactly `sent`, in any order.
pub fn assert_each_once(tag: &str, heard: &[Vec<u8>], sent: &[Vec<u8>]) {
    let mut mine: Vec<&Vec<u8>> = heard
        .iter()
        .filter(|m| m.starts_with(tag.as_bytes()))
        .collect();
    let mut expected: Vec<&Vec<u8>> = sent.iter().collect();
    mine.sort();
    expected.sort();
    assert_eq!(mine, expected, "echoes lost or repeated");
}

/// Collects the echoes to `cid` waiting now, or the next within `patience` when none is.
///
/// Only an echo ends the wait: the agent's other answers (each send's `MessageSendSuccess`)
/// arrive on the same stream, and one of them ending it would read as "nothing more is coming"
/// while echoes are still on their way.
pub async fn drain_echoes<S>(stream: &mut S, cid: u64, heard: &mut Vec<Vec<u8>>, patience: Duration)
where
    S: Stream<Item = InternalServiceResponse> + Unpin,
{
    let mut deadline = Instant::now() + patience;
    while let Ok(Some(response)) = tokio::time::timeout_at(deadline, stream.next()).await {
        if let InternalServiceResponse::MessageNotification(m) = response {
            if m.cid == cid {
                heard.push(m.message);
                deadline = Instant::now() + Duration::from_millis(1);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{assert_each_once, drain_echoes};
    use citadel_internal_service_types::{
        InternalServiceResponse, MessageNotification, MessageSendSuccess,
    };
    use citadel_io::tokio;
    use futures::StreamExt;
    use std::time::Duration;

    fn named(tag: &str, ids: &[usize]) -> Vec<Vec<u8>> {
        ids.iter()
            .map(|i| format!("{tag}{i}").into_bytes())
            .collect()
    }

    #[test]
    fn echoes_swapped_and_mixed_with_others_pass() {
        let mut heard = named("t", &[1, 0, 2]);
        heard.push(b"other".to_vec());
        assert_each_once("t", &heard, &named("t", &[0, 1, 2]));
    }

    #[test]
    #[should_panic(expected = "echoes lost or repeated")]
    fn a_lost_echo_fails() {
        assert_each_once("t", &named("t", &[0, 2]), &named("t", &[0, 1, 2]));
    }

    #[test]
    #[should_panic(expected = "echoes lost or repeated")]
    fn a_repeated_echo_fails() {
        assert_each_once("t", &named("t", &[0, 1, 1, 2]), &named("t", &[0, 1, 2]));
    }

    fn ack() -> InternalServiceResponse {
        InternalServiceResponse::MessageSendSuccess(MessageSendSuccess {
            cid: 7,
            peer_cid: None,
            request_id: None,
        })
    }

    fn echo(text: &str) -> InternalServiceResponse {
        InternalServiceResponse::MessageNotification(MessageNotification {
            message: text.as_bytes().to_vec(),
            cid: 7,
            peer_cid: 0,
            request_id: None,
        })
    }

    /// The failure the upgrade tests saw: the last sends' acks are waiting, their echoes are
    /// 50 ms behind. A wait that ended on the acks read the echoes as lost.
    #[tokio::test(start_paused = true)]
    async fn an_ack_ahead_of_an_echo_does_not_end_the_wait() {
        let slow_echo = futures::stream::once(async {
            tokio::time::sleep(Duration::from_millis(50)).await;
            echo("t2")
        });
        let mut stream = Box::pin(futures::stream::iter([ack(), ack()]).chain(slow_echo));
        let mut heard = Vec::new();
        drain_echoes(&mut stream, 7, &mut heard, Duration::from_secs(10)).await;
        assert_eq!(heard, vec![b"t2".to_vec()]);
    }
}
