//! A client's probe is proven by its server's echo, survives probes lost early, and fails without
//! an echo within the deadline; the echo answers only probes.

use super::*;
use crate::proto::misc::native_io::NativeIO;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::misc::stream_conformance::Connect;
use crate::proto::misc::stream_conformance_tests::{run, webtransport_listener};
use std::time::Duration;

async fn pair() -> (SessionDatagrams, SessionDatagrams, impl Sized) {
    let mut wt = webtransport_listener();
    let (client, server) = wt.connect().await;
    let c = NativeIO::session_datagrams(&client).unwrap();
    let s = NativeIO::session_datagrams(&server).unwrap();
    (c, s, (client, server, wt))
}

#[test]
fn a_probe_the_server_echoes_is_proven() {
    run(async {
        let (client, server, _keep) = pair().await;
        let (_stop, stopped) = oneshot::channel();
        drop(citadel_io::tokio::task::spawn_local(echo(server, stopped)));
        assert!(proven(&client).await);
    });
}

#[test]
fn probes_lost_early_do_not_fail_the_proof() {
    run(async {
        let (client, server, _keep) = pair().await;
        let (_stop, stopped) = oneshot::channel();
        // Nothing answers the first few probes, as if they were lost.
        drop(citadel_io::tokio::task::spawn_local(async move {
            sleep(PROBE_INTERVAL * 3).await;
            echo(server, stopped).await
        }));
        assert!(proven(&client).await);
    });
}

#[test]
fn an_unanswered_probe_fails_within_the_deadline() {
    run(async {
        let (client, _server, _keep) = pair().await;
        let start = Instant::now();
        assert!(!proven(&client).await);
        let took = start.elapsed();
        assert!(took >= PROBE_DEADLINE, "gave up after {took:?}");
        assert!(
            took < PROBE_DEADLINE + Duration::from_millis(500),
            "took {took:?}"
        );
    });
}

#[test]
fn the_echo_answers_only_probes_and_stops_when_told() {
    run(async {
        let (client, server, _keep) = pair().await;
        let (stop, stopped) = oneshot::channel();
        let echoing = citadel_io::tokio::task::spawn_local(echo(server, stopped));
        assert!(client.send_raw(b"not a probe"));
        let heard = timeout(PROBE_INTERVAL * 3, client.recv_raw()).await;
        assert!(
            heard.is_err(),
            "a datagram that is not a probe was answered"
        );
        drop(stop);
        timeout(Duration::from_secs(1), echoing)
            .await
            .expect("the echo did not stop")
            .unwrap();
        assert!(!proven(&client).await, "a stopped echo still answered");
    });
}

/// Control: treat an ended session's probe as merely unanswered and the client retries it at once,
/// without a wait, until `PROBE_ECHO_LIMIT`: on a single-threaded node nothing else runs meanwhile.
#[test]
fn datagrams_whose_session_ended_stop_the_probing_at_once() {
    run(async {
        let (client, server, keep) = pair().await;
        // The server's end goes, as a heal's old link does.
        drop((server, keep));
        sleep(PROBE_INTERVAL).await;
        assert_eq!(probe_once(&client).await, Proof::Closed);
        let start = Instant::now();
        assert!(probe_until_taken(client).await.is_none());
        let took = start.elapsed();
        assert!(
            took < PROBE_DEADLINE,
            "probed an ended session for {took:?}"
        );
    });
}

#[test]
fn a_client_keeps_probing_until_its_server_answers_then_takes_the_datagrams() {
    run(async {
        let (client, server, _keep) = pair().await;
        let (_stop, stopped) = oneshot::channel();
        drop(citadel_io::tokio::task::spawn_local(async move {
            sleep(PROBE_DEADLINE + PROBE_INTERVAL).await;
            echo(server, stopped).await
        }));
        assert!(probe_until_taken(client).await.is_some());
    });
}
