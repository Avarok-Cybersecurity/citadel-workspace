//! For the Migrate tests (SWAP.md §2, TESTS.md E1–E7): a session of the journal rig's echo server
//! moved onto another path to the same server, while numbered messages run both ways.

use super::PATIENCE;
use citadel_io::tokio;
use citadel_sdk::prelude::*;
use futures::StreamExt;
use std::net::SocketAddr;
use std::time::Duration;
use tokio::time::Instant;

/// Moves the session of `conn` onto a new path to `to`.
pub async fn migrate_to(
    conn: &CitadelClientServerConnection<StackedRatchet>,
    to: SocketAddr,
) -> Result<(), NetworkError> {
    migrate_session(conn.remote(), conn.cid, to).await
}

/// Moves the C2S session `session_cid` of the node `remote` onto a new path to `to`.
pub async fn migrate_session(
    remote: &NodeRemote<StackedRatchet>,
    session_cid: u64,
    to: SocketAddr,
) -> Result<(), NetworkError> {
    migrate_session_to(
        remote,
        session_cid,
        MigratePath::To {
            addr: to,
            endpoint: None,
        },
    )
    .await
}

/// Moves the C2S session `session_cid` of the node `remote` onto `to`, however it is dialled.
pub async fn migrate_session_to(
    remote: &NodeRemote<StackedRatchet>,
    session_cid: u64,
    to: MigratePath,
) -> Result<(), NetworkError> {
    migrate_outcome(remote, session_cid, to)
        .await?
        .map_err(|failure| NetworkError::msg(failure.to_string()))
}

/// The node's answer to a migrate of `session_cid` onto `to`; `Err` when it could not be asked.
pub async fn migrate_outcome(
    remote: &NodeRemote<StackedRatchet>,
    session_cid: u64,
    to: MigratePath,
) -> Result<Result<(), MigrateFailure>, NetworkError> {
    let request = NodeRequest::MigrateSession(MigrateSession { session_cid, to });
    let mut answers = remote.send_callback_subscription(request).await?;
    let answered = async {
        while let Some(answer) = answers.next().await {
            if let NodeResult::Migrate(MigrateResult { outcome, .. }) = answer {
                return Ok(outcome);
            }
        }
        Err(NetworkError::msg(
            "the node ended before it answered the migrate",
        ))
    };
    tokio::time::timeout(PATIENCE, answered)
        .await
        .expect("the migrate never answered")
}

/// Sends `count` messages named `{tag}{i}`, `every` apart, and checks every echo arrives once and
/// in order, while the session migrates to `to` once the `at`th was sent. Returns each echo's
/// arrival time.
pub async fn migrate_amid_traffic(
    conn: &CitadelClientServerConnection<StackedRatchet>,
    halves: Halves<'_>,
    to: SocketAddr,
    traffic: (&str, usize, usize, Duration),
) -> Result<Vec<Instant>, NetworkError> {
    migrate_amid_traffic_then(conn, halves, to, traffic, || {}).await
}

/// [`migrate_amid_traffic`], calling `then` as soon as the migrate returned.
pub async fn migrate_amid_traffic_then(
    conn: &CitadelClientServerConnection<StackedRatchet>,
    halves: Halves<'_>,
    to: SocketAddr,
    traffic: (&str, usize, usize, Duration),
    then: impl FnOnce(),
) -> Result<Vec<Instant>, NetworkError> {
    let to = MigratePath::To {
        addr: to,
        endpoint: None,
    };
    migrate_onto_amid_traffic_then(conn, halves, to, traffic, then).await
}

/// [`migrate_amid_traffic_then`] onto a path of any kind.
pub async fn migrate_onto_amid_traffic_then(
    conn: &CitadelClientServerConnection<StackedRatchet>,
    (tx, rx): Halves<'_>,
    to: MigratePath,
    (tag, count, at, every): (&str, usize, usize, Duration),
    then: impl FnOnce(),
) -> Result<Vec<Instant>, NetworkError> {
    let (started, starts) = tokio::sync::oneshot::channel();
    let send = async {
        let mut started = Some(started);
        for i in 0..count {
            tx.send(SecBuffer::from(format!("{tag}{i}").as_bytes()))
                .await?;
            if i == at {
                let _ = started.take().map(|started| started.send(()));
            }
            tokio::time::sleep(every).await;
        }
        Ok::<_, NetworkError>(())
    };
    let read = async {
        let mut arrivals = Vec::with_capacity(count);
        for i in 0..count {
            echo_of(rx, &format!("{tag}{i}")).await;
            arrivals.push(Instant::now());
        }
        arrivals
    };
    let migrate = async {
        starts.await.expect("the sender stopped");
        let moved = migrate_session_to(conn.remote(), conn.cid, to).await;
        then();
        moved
    };
    let (sent, arrivals, moved) = tokio::join!(send, read, migrate);
    sent.and(moved).map(|()| arrivals)
}

pub type Halves<'a> = (
    &'a mut PeerChannelSendHalf<StackedRatchet>,
    &'a mut PeerChannelRecvHalf<StackedRatchet>,
);

/// The next echo is `sent`: not lost, not repeated, not out of order.
pub async fn echo_of(rx: &mut PeerChannelRecvHalf<StackedRatchet>, sent: &str) {
    let echo = tokio::time::timeout(PATIENCE, rx.next()).await;
    let echo = echo.unwrap_or_else(|_| panic!("no echo of {sent}"));
    assert_eq!(
        String::from_utf8_lossy(echo.expect("the channel ended").as_ref()),
        sent,
        "a message arrived twice, out of order, or not at all"
    );
}

/// Sends `count` messages named `{tag}{i}` and reads each echo back, in order.
pub async fn echoes(
    tx: &mut PeerChannelSendHalf<StackedRatchet>,
    rx: &mut PeerChannelRecvHalf<StackedRatchet>,
    tag: &str,
    count: usize,
) -> Result<(), NetworkError> {
    for i in 0..count {
        let sent = format!("{tag}{i}");
        tx.send(SecBuffer::from(sent.as_bytes())).await?;
        echo_of(rx, &sent).await;
    }
    Ok(())
}
